import type { GameEvent, PlayerId, ReplayResult } from "../engine/types";
import { replay } from "../engine/replay";
import { type NewEvent, rejectionReason, removeAt, replaceAt, stamp, withoutLastHand } from "../app/log";
import { appendRefusal, claimAfter, deleteRefusal, HOST_LOST_AFTER, replaceRefusal, transferRefusal, undoRefusal } from "./rules";
import { ConflictError, PermissionError, type Member, type Presence, type RoomSnapshot, type SyncBackend } from "./types";

// One phone's view of a shared game. Framework-free so it can be tested with
// several simulated phones; useRoomGame.ts wraps it for React.
//
// Sending an entry:
//  1. Check it here first: is this phone allowed (rules.ts), and does the
//     engine accept it against the latest log?
//  2. Send it with the log version this phone last saw.
//  3. If someone else changed the log first (ConflictError), reload, check
//     again against the new log, and retry. An entry that no longer makes
//     sense (e.g. two people tapped for the same turn) gets the engine's reason.
//
// Presence: every phone sends a heartbeat every few seconds, which also
// returns how long ago each phone was last heard from (by the server's
// clock, so phones with wrong clocks still agree). Between heartbeats the
// time since is counted up locally.

const MAX_TRIES = 3;

export class RoomClient {
  private snap: RoomSnapshot | null = null;
  private cached: { version: number; result: ReplayResult } | null = null;
  private readonly listeners = new Set<() => void>();
  /** Last word from the server on who's online, and when (this phone's clock) it arrived. */
  private seen: { presence: Presence; at: number } | null = null;

  constructor(
    readonly backend: SyncBackend,
    readonly roomId: string,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  get snapshot(): RoomSnapshot | null {
    return this.snap;
  }

  get me(): Member | undefined {
    return this.snap?.members.find((m) => m.uid === this.snap!.me);
  }

  /** replay(events), cached per version. */
  get replayed(): ReplayResult {
    const snap = this.snap;
    if (!snap) return { state: null, error: null };
    if (this.cached?.version !== snap.version) this.cached = { version: snap.version, result: replay(snap.events) };
    return this.cached.result;
  }

  onChange(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  async refresh(): Promise<void> {
    const snap = await this.backend.load(this.roomId);
    this.snap = snap;
    this.seen = {
      presence: Object.fromEntries(snap.members.map((m) => [m.uid, { seenAgo: m.seenAgo, away: m.away }])),
      at: this.clock(),
    };
    this.listeners.forEach((f) => f());
  }

  /** Tells the server this phone is here and learns who else is. */
  async heartbeat(): Promise<void> {
    const presence = await this.backend.heartbeat(this.roomId);
    this.seen = { presence, at: this.clock() };
    // Someone new joined, or a phone vanished: pick up the member list.
    const known = new Set(this.snap?.members.map((m) => m.uid) ?? []);
    const ids = Object.keys(presence);
    if (ids.length !== known.size || ids.some((id) => !known.has(id))) await this.refresh();
    else this.listeners.forEach((f) => f());
  }

  /** Seconds since the server last heard from this phone, counting up since our last word from it. */
  secondsSilent(uid: string): number | null {
    const seen = this.seen;
    const p = seen?.presence[uid];
    if (!seen || !p || typeof p.seenAgo !== "number") return null;
    return p.seenAgo + (this.clock() - seen.at) / 1000;
  }

  /** Did this phone say it was going to sleep (as of our last word from the server)? */
  isAway(uid: string): boolean {
    return !!this.seen?.presence[uid]?.away;
  }

  /**
   * The host's status as this phone sees it, or null if it can't tell (it
   * hasn't heard from the server recently itself, so it may be the one
   * that's offline). `claimIn` = seconds until anyone may take over.
   */
  hostStatus(): { silentFor: number; away: boolean; claimIn: number } | null {
    const host = this.snap?.members.find((m) => m.isHost);
    if (!host || !this.seen) return null;
    if ((this.clock() - this.seen.at) / 1000 > HOST_LOST_AFTER) return null;
    const silentFor = this.secondsSilent(host.uid);
    if (silentFor === null) return null;
    const away = this.isAway(host.uid);
    return { silentFor, away, claimIn: Math.max(0, Math.ceil(claimAfter({ ...host, away }) - silentFor)) };
  }

  /**
   * How long the host has been silent, or null if this phone can't tell
   * (it hasn't heard from the server recently itself, so it may be the one
   * that's offline).
   */
  hostSilentFor(): number | null {
    return this.hostStatus()?.silentFor ?? null;
  }

  /** Fire-and-forget: this page is being hidden (away) or closed. */
  setAway(away: boolean): void {
    // "Closed" is stamped 1 ms later so it wins over an "away" sent in the same millisecond.
    if (this.snap) this.backend.setAway(this.roomId, away, Date.now() + (away ? 0 : 1));
  }

  /** Host only: deletes the game for everyone. */
  async deleteRoom(): Promise<string | null> {
    const refused = deleteRefusal(this.me);
    if (refused) return refused;
    try {
      await this.backend.deleteRoom(this.roomId);
      return null;
    } catch (err) {
      return message(err);
    }
  }

  /** Adds an event to the end of the log. Returns null, or why it wasn't added. */
  async submit(e: NewEvent): Promise<string | null> {
    let reloaded = false;
    for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
      const snap = this.snap;
      if (!snap) return "Still loading the game";
      const { state, error } = this.replayed;
      const event = stamp(e);
      const refused = error
        ? `Event ${error.index + 1} is no longer valid. The host needs to fix it in the log.`
        : (appendRefusal(this.me, event) ?? rejectionReason(state, event));
      if (refused) {
        // This phone's view may just be behind (e.g. it hasn't heard about
        // the previous player's action yet). Reload once before refusing.
        if (reloaded) return refused;
        reloaded = true;
        await this.refresh();
        attempt--;
        continue;
      }
      try {
        await this.backend.append(this.roomId, snap.version, event);
        await this.refresh();
        return null;
      } catch (err) {
        if (err instanceof ConflictError) {
          await this.refresh(); // someone else went first: check again against the new log
          reloaded = true;
          continue;
        }
        return message(err);
      }
    }
    return "The game is changing quickly. Try again.";
  }

  async undo(): Promise<string | null> {
    return this.rewrite((snap) => {
      const refused = undoRefusal(this.me, snap.events[snap.events.length - 1]);
      if (refused) throw new PermissionError(refused);
      return this.backend.undo(this.roomId, snap.version);
    }, true);
  }

  async replaceEvent(index: number, next: NewEvent): Promise<string | null> {
    return this.rewrite((snap) => this.replace(snap, replaceAt(snap.events, index, next)));
  }

  async deleteEvent(index: number): Promise<string | null> {
    return this.rewrite((snap) => this.replace(snap, removeAt(snap.events, index)));
  }

  /** Host only: takes back the most recent hand (deal, actions, awards). */
  async undoHand(): Promise<string | null> {
    return this.rewrite((snap) => this.replace(snap, withoutLastHand(snap.events)));
  }

  async claim(playerId: PlayerId | null): Promise<string | null> {
    return this.simple(() => this.backend.claimPlayer(this.roomId, playerId));
  }

  async release(playerId: PlayerId): Promise<string | null> {
    return this.simple(() => this.backend.releasePlayer(this.roomId, playerId));
  }

  async transferHost(toUid: string): Promise<string | null> {
    if (this.snap && !this.snap.members.some((m) => m.uid === toUid)) await this.refresh(); // maybe just joined
    const refused = transferRefusal(this.me, this.snap?.members.find((m) => m.uid === toUid));
    if (refused) return refused;
    return this.simple(() => this.backend.transferHost(this.roomId, toUid));
  }

  /** The server decides whether the host has really been gone long enough. */
  async claimHost(): Promise<string | null> {
    return this.simple(() => this.backend.claimHost(this.roomId));
  }

  private replace(snap: RoomSnapshot, events: GameEvent[]) {
    const refused = replaceRefusal(this.me);
    if (refused) throw new PermissionError(refused);
    return this.backend.replaceLog(this.roomId, snap.version, events);
  }

  /**
   * Edits, deletes and undo point at a specific event, so if the log changed
   * underneath we don't retry blindly: we reload and ask the person to look
   * again. (Undo is retried: "remove the last event" still means the same.)
   */
  private async rewrite(op: (snap: RoomSnapshot) => Promise<void>, retry = false): Promise<string | null> {
    for (let attempt = 0; attempt < (retry ? MAX_TRIES : 1); attempt++) {
      const snap = this.snap;
      if (!snap) return "Still loading the game";
      try {
        await op(snap);
        await this.refresh();
        return null;
      } catch (err) {
        if (err instanceof ConflictError) {
          await this.refresh();
          if (retry) continue;
          return "Someone changed the game just now. Check the log and try again.";
        }
        return message(err);
      }
    }
    return "The game is changing quickly. Try again.";
  }

  private async simple(op: () => Promise<void>): Promise<string | null> {
    try {
      await op();
      await this.refresh();
      return null;
    } catch (err) {
      return message(err);
    }
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
