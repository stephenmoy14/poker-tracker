import type { GameEvent, PlayerId } from "../engine/types";

// Shared games ("rooms"). The room's event log lives on the server; every
// phone replays it with the engine. Writes carry the log version the phone
// last saw, so two phones can't both append "next" without one of them
// re-checking first.

export interface Member {
  uid: string; // anonymous auth user id (one per phone/browser)
  isHost: boolean;
  playerId: PlayerId | null; // which player this phone acts for, if any
  /** Seconds since the server last heard from this phone (by the server's clock). */
  seenAgo: number;
  /** The phone said it was going into the background (screen locked, app switched). */
  away: boolean;
}

export interface RoomSnapshot {
  roomId: string;
  code: string; // short code people type to join, e.g. "K7P2QX"
  name: string;
  version: number; // bumps on every change to the log
  events: GameEvent[];
  members: Member[];
  me: string; // this phone's uid
}

export interface SyncBackend {
  /** Human-readable name for the UI, e.g. "Supabase" or "this browser". */
  readonly label: string;
  createRoom(name: string, events: GameEvent[]): Promise<{ roomId: string; code: string }>;
  /** Joins by code (idempotent) and returns the room id. */
  joinRoom(code: string): Promise<{ roomId: string }>;
  load(roomId: string): Promise<RoomSnapshot>;
  append(roomId: string, expectedVersion: number, event: GameEvent): Promise<void>;
  undo(roomId: string, expectedVersion: number): Promise<void>;
  /** Host only: replace the whole log (edits and deletes). */
  replaceLog(roomId: string, expectedVersion: number, events: GameEvent[]): Promise<void>;
  /** Link this phone to a player (null = just watching). */
  claimPlayer(roomId: string, playerId: PlayerId | null): Promise<void>;
  /** Host only: free a player claimed by a phone that's gone. */
  releasePlayer(roomId: string, playerId: PlayerId): Promise<void>;
  /**
   * "I'm still here": records that this phone is online and returns how long
   * ago every phone in the room was last heard from. Phones call it every
   * few seconds. It doesn't count as a change to the room.
   */
  heartbeat(roomId: string): Promise<Presence>;
  /** Host only: hand hosting to another phone in the room. */
  transferHost(roomId: string, toUid: string): Promise<void>;
  /** Become host because the host's phone has been silent too long (see rules.ts). */
  claimHost(roomId: string): Promise<void>;
  /**
   * Sent as the page is hidden (`away` true: screen locked or app switched)
   * or closed (`away` false: gone for good). Must work while the page is
   * being frozen, so it's fire-and-forget. `at` is this phone's clock, so a
   * late "away" can't override a later "closed".
   */
  setAway(roomId: string, away: boolean, at: number): void;
  /** Host only: delete the game for everyone. */
  deleteRoom(roomId: string): Promise<void>;
  /** Calls back on any change to the room; `onStatus` reports whether the live connection is up. */
  subscribe(roomId: string, onChange: () => void, onStatus?: (live: boolean) => void): () => void;
  /**
   * Quick reactions: broadcast to every phone in the room (this one too) and
   * never stored. Fire-and-forget; a lost emote doesn't matter.
   */
  sendEmote(roomId: string, emote: Emote): void;
  onEmote(roomId: string, onEmote: (emote: Emote) => void): () => void;
}

/** A quick reaction shown over a player's seat for a few seconds. */
export interface Emote {
  playerId: PlayerId;
  emoji: string;
}

/** uid -> how long since that phone was last heard from, and whether it said it was going to sleep. */
export type Presence = Record<string, { seenAgo: number; away: boolean }>;

/** Someone else changed the log first. Reload, re-check, retry. */
export class ConflictError extends Error {
  constructor() {
    super("Someone else just changed the game");
    this.name = "ConflictError";
  }
}

/** The server refused: not allowed for this phone. */
export class PermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermissionError";
  }
}
