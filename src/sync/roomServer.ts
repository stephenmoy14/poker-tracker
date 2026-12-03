import type { GameEvent, PlayerId } from "../engine/types";
import {
  appendRefusal, claimHostRefusal, deleteRefusal, enteredBy, eventRefusal, MAX_EVENTS_PER_ROOM, MAX_OPEN_HOSTED,
  replaceRefusal, ROOM_EXPIRY_DAYS, ROOM_GONE, TOO_MANY_GAMES, transferRefusal, undoRefusal,
} from "./rules";
import { ConflictError, PermissionError, type Member, type Presence, type RoomSnapshot } from "./types";

// A stand-in for the database: the same rooms, versions, permission and
// event checks as supabase/migrations (0001, 0002, 0004, 0005), on plain data. It
// doesn't rate-limit (that only matters on a shared server). Used by the
// tests (memoryBackend.ts) and the "share between tabs" mode (localBackend.ts).

export interface RoomRecord {
  id: string;
  code: string;
  name: string;
  version: number;
  events: GameEvent[];
  members: StoredMember[];
}

/** A member as stored: when the server last heard from them (ms), not "seconds ago". */
export interface StoredMember {
  uid: string;
  isHost: boolean;
  playerId: PlayerId | null;
  lastSeen?: number; // missing in rooms saved before hand-over existed = long ago
  away?: boolean;
  awayAt?: number; // the phone's own clock when it last said away/closed
}

export interface ServerData {
  rooms: Record<string, RoomRecord>;
}

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I

export function randomCode(random: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < 6; i++) code += CODE_CHARS[Math.floor(random() * CODE_CHARS.length)];
  return code;
}

export class RoomServer {
  constructor(
    private readonly data: ServerData,
    private readonly makeId: () => string,
    private readonly makeCode: () => string = () => randomCode(),
    private readonly now: () => number = () => Date.now(),
  ) {}

  createRoom(uid: string, name: string, events: GameEvent[]) {
    this.deleteExpired();
    const hosting = Object.values(this.data.rooms).filter(
      (r) => r.members.some((m) => m.uid === uid && m.isHost) && !r.events.some((e) => e.type === "game_ended"),
    );
    if (hosting.length >= MAX_OPEN_HOSTED) throw new Error(TOO_MANY_GAMES);
    checkLog(events);
    let code = this.makeCode();
    while (Object.values(this.data.rooms).some((r) => r.code === code)) code = this.makeCode();
    const id = this.makeId();
    this.data.rooms[id] = {
      id,
      code,
      name: (name.trim() || "Game").slice(0, 60),
      version: 1,
      events: events.map((e) => ({ ...e, by: "host" as const, at: this.now() })),
      members: [{ uid, isHost: true, playerId: null, lastSeen: this.now() }],
    };
    return { roomId: id, code };
  }

  joinRoom(uid: string, code: string) {
    const room = Object.values(this.data.rooms).find((r) => r.code === code.trim().toUpperCase());
    if (!room) throw new Error("No game with that code");
    if (!room.members.some((m) => m.uid === uid)) {
      room.members.push({ uid, isHost: false, playerId: null, lastSeen: this.now() });
    }
    return { roomId: room.id };
  }

  load(uid: string, roomId: string): RoomSnapshot {
    const room = this.memberRoom(uid, roomId);
    return {
      roomId: room.id,
      code: room.code,
      name: room.name,
      version: room.version,
      events: structuredCopy(room.events),
      members: this.members(room),
      me: uid,
    };
  }

  append(uid: string, roomId: string, expectedVersion: number, event: GameEvent) {
    const room = this.memberRoom(uid, roomId);
    if (room.version !== expectedVersion) throw new ConflictError();
    const shape = eventRefusal(event);
    if (shape) throw new Error(shape);
    const me = this.member(room, uid)!;
    refuse(appendRefusal(me, event));
    if (room.events.some((e) => e.id === event.id)) throw new Error("That event was already added");
    if (room.events.length >= MAX_EVENTS_PER_ROOM) throw new Error("This game's log is full (20,000 events)");
    // Who entered it and when, from the server's point of view.
    room.events.push({ ...event, by: enteredBy(me), at: this.now() });
    room.version++;
  }

  undo(uid: string, roomId: string, expectedVersion: number) {
    const room = this.memberRoom(uid, roomId);
    if (room.version !== expectedVersion) throw new ConflictError();
    refuse(undoRefusal(this.member(room, uid), room.events[room.events.length - 1]));
    room.events.pop();
    room.version++;
  }

  replaceLog(uid: string, roomId: string, expectedVersion: number, events: GameEvent[]) {
    const room = this.memberRoom(uid, roomId);
    if (room.version !== expectedVersion) throw new ConflictError();
    refuse(replaceRefusal(this.member(room, uid)));
    checkLog(events);
    // Events already in the log keep who entered them and when; new ones are the host's, now.
    const old = new Map(room.events.map((e) => [e.id, e]));
    room.events = events.map((e) => {
      const before = old.get(e.id);
      return before ? { ...e, by: before.by, at: before.at } : { ...e, by: "host" as const, at: this.now() };
    });
    room.version++;
  }

  claimPlayer(uid: string, roomId: string, playerId: PlayerId | null) {
    const room = this.memberRoom(uid, roomId);
    const me = stored(room, uid)!;
    if (playerId !== null) {
      if (!room.events.some((e) => e.type === "player_joined" && e.playerId === playerId)) {
        throw new Error("No such player in this game");
      }
      const holder = room.members.find((m) => m.playerId === playerId && m.uid !== uid);
      if (holder) throw new PermissionError("Another phone already plays as them. The host can free that seat.");
    }
    me.playerId = playerId;
  }

  releasePlayer(uid: string, roomId: string, playerId: PlayerId) {
    const room = this.memberRoom(uid, roomId);
    refuse(replaceRefusal(this.member(room, uid)));
    for (const m of room.members) if (m.playerId === playerId) m.playerId = null;
  }

  heartbeat(uid: string, roomId: string): Presence {
    const room = this.memberRoom(uid, roomId);
    const me = stored(room, uid)!;
    me.lastSeen = this.now();
    me.away = false;
    delete me.awayAt;
    return Object.fromEntries(this.members(room).map((m) => [m.uid, { seenAgo: m.seenAgo, away: m.away }]));
  }

  setAway(uid: string, roomId: string, away: boolean, at: number) {
    const me = stored(this.memberRoom(uid, roomId), uid)!;
    if ((me.awayAt ?? 0) > at) return; // an older message arriving late
    me.away = away;
    me.awayAt = at;
    me.lastSeen = this.now();
  }

  deleteRoom(uid: string, roomId: string) {
    const room = this.memberRoom(uid, roomId);
    refuse(deleteRefusal(this.member(room, uid)));
    delete this.data.rooms[roomId];
  }

  /** Rooms nobody has opened for ROOM_EXPIRY_DAYS. */
  private deleteExpired() {
    const cutoff = this.now() - ROOM_EXPIRY_DAYS * 86_400_000;
    for (const room of Object.values(this.data.rooms)) {
      const seen = room.members.map((m) => m.lastSeen).filter((t): t is number => t !== undefined);
      if (seen.length > 0 && Math.max(...seen) < cutoff) delete this.data.rooms[room.id];
    }
  }

  transferHost(uid: string, roomId: string, toUid: string) {
    const room = this.memberRoom(uid, roomId);
    refuse(transferRefusal(this.member(room, uid), this.member(room, toUid)));
    this.makeHost(room, toUid);
  }

  claimHost(uid: string, roomId: string) {
    const room = this.memberRoom(uid, roomId);
    refuse(claimHostRefusal(this.member(room, uid), this.members(room)));
    this.makeHost(room, uid);
  }

  private makeHost(room: RoomRecord, uid: string) {
    for (const m of room.members) m.isHost = m.uid === uid;
    const host = stored(room, uid)!;
    host.lastSeen = this.now();
    host.away = false;
  }

  private memberRoom(uid: string, roomId: string): RoomRecord {
    const room = this.data.rooms[roomId];
    if (!room) throw new PermissionError(ROOM_GONE);
    if (!stored(room, uid)) throw new PermissionError("You're not in this game");
    return room;
  }

  /** Members as phones see them: seconds since last heard from, by this server's clock. */
  private members(room: RoomRecord): Member[] {
    const now = this.now();
    return room.members.map((m) => ({
      uid: m.uid,
      isHost: m.isHost,
      playerId: m.playerId,
      seenAgo: Math.max(0, Math.floor((now - (m.lastSeen ?? 0)) / 1000)),
      away: !!m.away,
    }));
  }

  private member(room: RoomRecord, uid: string): Member | undefined {
    return this.members(room).find((m) => m.uid === uid);
  }
}

function checkLog(events: GameEvent[]) {
  if (events[0]?.type !== "game_created") throw new Error("A room's log must start with game_created");
  if (events.length > MAX_EVENTS_PER_ROOM) throw new Error("This game's log is full (20,000 events)");
  for (const e of events) {
    const shape = eventRefusal(e);
    if (shape) throw new Error(shape);
  }
  if (new Set(events.map((e) => e.id)).size !== events.length) throw new Error("Two events have the same id");
}

function stored(room: RoomRecord, uid: string): StoredMember | undefined {
  return room.members.find((m) => m.uid === uid);
}

function refuse(reason: string | null) {
  if (reason) throw new PermissionError(reason);
}

function structuredCopy<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
