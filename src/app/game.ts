import type { GameEvent, GameState, PlayerId, ReplayError } from "../engine/types";
import type { NewEvent } from "./log";
import type { Member } from "../sync/types";
import type { ShownEmotes } from "./emotes";

/**
 * What every screen works with, whether the game lives on this phone only
 * (useGame.ts) or is shared between phones (useRoomGame.ts). Changes are async
 * and resolve to null, or to the reason they weren't made.
 */
export interface Game {
  events: GameEvent[];
  state: GameState | null;
  error: ReplayError | null;
  dispatch(e: NewEvent): Promise<string | null>;
  undo(): Promise<string | null>;
  replaceEvent(index: number, next: NewEvent): Promise<string | null>;
  deleteEvent(index: number): Promise<string | null>;
  /** Host only: take back the most recent hand entirely (log.ts withoutLastHand). */
  undoHand(): Promise<string | null>;
  /** A change is on its way to the server. */
  pending: boolean;
  /** This browser refused to save (local games only). */
  saveFailed: boolean;
  can: Capabilities;
  room: RoomInfo | null;
}

export interface Capabilities {
  /** Deal, award, add players, rebuys, edit history, end the game. */
  host: boolean;
  /** Enter actions for this player. */
  actFor(playerId: PlayerId): boolean;
  /** Undo the last event. */
  undo: boolean;
}

export interface RoomInfo {
  code: string;
  name: string;
  members: Member[];
  me: Member | undefined;
  /** Live connection to the server is up. */
  live: boolean;
  /** Where the room lives, e.g. "Supabase" or "this browser". */
  backendLabel: string;
  claim(playerId: PlayerId | null): Promise<string | null>;
  release(playerId: PlayerId): Promise<string | null>;
  /**
   * Set when the host's phone has gone quiet (never on the host's own
   * phone). `claimIn` counts down to 0, when anyone can take over.
   */
  hostLost: { claimIn: number; away: boolean } | null;
  /** Has this phone been heard from recently? */
  online(uid: string): boolean;
  /** Did this phone say it's locked / in the background? */
  away(uid: string): boolean;
  /** Something wrong on the server's side that the owner should fix (e.g. a migration not run). */
  serverProblem: string | null;
  /** Host only: delete the game for everyone, then go home. */
  deleteRoom(): Promise<string | null>;
  /** Host only: hand hosting to another phone. */
  transferHost(uid: string): Promise<string | null>;
  /** Take over as host after the host's phone has been gone a while. */
  claimHost(): Promise<string | null>;
  /** Emotes currently showing over seats. */
  emotes: ShownEmotes;
  /** Send a quick reaction as this phone's player (no-op if watching or too soon). */
  sendEmote(emoji: string): void;
  /** Sent one too recently to send another. */
  emoteCoolingDown: boolean;
}

export const EVERYTHING: Capabilities = { host: true, actFor: () => true, undo: true };
