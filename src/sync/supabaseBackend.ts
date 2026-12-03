import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import type { GameEvent, PlayerId } from "../engine/types";
import { ConflictError, PermissionError, type Emote, type Presence, type RoomSnapshot, type SyncBackend } from "./types";
import { isUnreachable, SERVER_OUTDATED, UnreachableError } from "./errors";

// Shared games on Supabase. Each phone signs in anonymously (no email or
// password; the session is remembered in this browser), reads the room with
// room_snapshot(), writes through the functions in
// supabase/migrations/0001_rooms.sql, and listens for changes to its room's
// row over Realtime.

export class SupabaseBackend implements SyncBackend {
  readonly label = "Supabase";
  private readonly client: SupabaseClient;
  private signingIn: Promise<void> | null = null;
  /** Kept up to date so setAway can send without waiting (the page is being frozen). */
  private token: string | null = null;

  constructor(
    private readonly url: string,
    private readonly anonKey: string,
  ) {
    this.client = createClient(url, anonKey);
    this.client.auth.onAuthStateChange((_event, session) => {
      this.token = session?.access_token ?? null;
    });
  }

  /** Signs in anonymously once per browser (the session persists). */
  private session(): Promise<void> {
    this.signingIn ??= (async () => {
      const { data } = await this.client.auth.getSession();
      if (data.session) return;
      let error: { message: string } | null;
      try {
        ({ error } = await this.client.auth.signInAnonymously());
      } catch {
        throw new UnreachableError();
      }
      if (error) {
        if (isUnreachable(error.message)) throw new UnreachableError();
        throw new Error(`Couldn't connect: ${error.message}. Is anonymous sign-in turned on in Supabase?`);
      }
    })().catch((err) => {
      this.signingIn = null;
      throw err;
    });
    return this.signingIn;
  }

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    await this.session();
    let data: unknown;
    let error: { message: string } | null;
    try {
      ({ data, error } = await this.client.rpc(fn, args));
    } catch {
      throw new UnreachableError(); // the request never got an answer
    }
    if (error) throw toError(error.message);
    return data as T;
  }

  async createRoom(name: string, events: GameEvent[]) {
    const rows = await this.rpc<{ room_id: string; code: string }[]>("create_room", { p_name: name, p_events: events });
    const row = rows[0];
    if (!row) throw new Error("The server didn't create the game");
    return { roomId: row.room_id, code: row.code };
  }

  async joinRoom(code: string) {
    // null = no such code (returned rather than raised so wrong guesses count towards the join limit)
    const roomId = await this.rpc<string | null>("join_room", { p_code: code });
    if (!roomId) throw new Error("No game with that code");
    return { roomId };
  }

  load(roomId: string) {
    return this.rpc<RoomSnapshot>("room_snapshot", { p_room: roomId });
  }

  async append(roomId: string, v: number, event: GameEvent) {
    await this.rpc("append_event", { p_room: roomId, p_expected_version: v, p_event: event });
  }

  async undo(roomId: string, v: number) {
    await this.rpc("undo_last", { p_room: roomId, p_expected_version: v });
  }

  async replaceLog(roomId: string, v: number, events: GameEvent[]) {
    await this.rpc("replace_log", { p_room: roomId, p_expected_version: v, p_events: events });
  }

  async claimPlayer(roomId: string, playerId: PlayerId | null) {
    await this.rpc("claim_player", { p_room: roomId, p_player: playerId });
  }

  async releasePlayer(roomId: string, playerId: PlayerId) {
    await this.rpc("release_player", { p_room: roomId, p_player: playerId });
  }

  async heartbeat(roomId: string): Promise<Presence> {
    return (await this.rpc<Presence | null>("heartbeat", { p_room: roomId })) ?? {};
  }

  async transferHost(roomId: string, toUid: string) {
    await this.rpc("transfer_host", { p_room: roomId, p_to: toUid });
  }

  async claimHost(roomId: string) {
    await this.rpc("claim_host", { p_room: roomId });
  }

  async deleteRoom(roomId: string) {
    await this.rpc("delete_room", { p_room: roomId });
  }

  setAway(roomId: string, away: boolean, at: number) {
    if (!this.token) return;
    // A plain fetch with keepalive, so the browser finishes sending it even
    // if the page is frozen or closed straight after.
    void fetch(`${this.url}/rest/v1/rpc/set_away`, {
      method: "POST",
      keepalive: true,
      headers: { apikey: this.anonKey, Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_room: roomId, p_away: away, p_at: at }),
    }).catch(() => {});
  }

  subscribe(roomId: string, onChange: () => void, onStatus?: (live: boolean) => void) {
    let channel: RealtimeChannel | null = null;
    let closed = false;
    void this.session().then(() => {
      if (closed) return;
      channel = this.client
        .channel(`room:${roomId}`)
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "rooms", filter: `id=eq.${roomId}` },
          () => onChange(),
        )
        .subscribe((status) => {
          const live = status === "SUBSCRIBED";
          onStatus?.(live);
          if (live) onChange(); // catch up on anything missed while connecting
        });
    });
    return () => {
      closed = true;
      if (channel) void this.client.removeChannel(channel);
    };
  }

  // Emotes go over a Realtime broadcast channel: phone to phone, nothing
  // written to the database.
  private readonly emoteChannels = new Map<string, RealtimeChannel>();

  sendEmote(roomId: string, emote: Emote) {
    void this.emoteChannels.get(roomId)?.send({ type: "broadcast", event: "emote", payload: emote });
  }

  onEmote(roomId: string, onEmote: (emote: Emote) => void) {
    let channel: RealtimeChannel | null = null;
    let closed = false;
    void this.session().then(() => {
      if (closed) return;
      channel = this.client
        .channel(`emotes:${roomId}`, { config: { broadcast: { self: true } } })
        .on("broadcast", { event: "emote" }, ({ payload }) => onEmote(payload as Emote))
        .subscribe();
      this.emoteChannels.set(roomId, channel);
    });
    return () => {
      closed = true;
      if (channel) {
        if (this.emoteChannels.get(roomId) === channel) this.emoteChannels.delete(roomId);
        void this.client.removeChannel(channel);
      }
    };
  }
}

function toError(message: string): Error {
  if (message === "conflict") return new ConflictError();
  if (/could not find the function|function .* does not exist/i.test(message)) return new Error(SERVER_OUTDATED);
  if (isUnreachable(message)) return new UnreachableError();
  if (message.startsWith("forbidden: ")) return new PermissionError(message.slice("forbidden: ".length));
  return new Error(message);
}
