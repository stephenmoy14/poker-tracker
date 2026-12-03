import type { GameEvent, PlayerId } from "../engine/types";
import type { Member } from "./types";

// Who may do what in a shared game. The same rules are enforced by the
// database functions (supabase/migrations) and by the in-browser stand-in
// server (roomServer.ts):
//   - The host may do anything.
//   - A phone linked to a player may only submit actions for that player,
//     and change that player's avatar.
//   - Anyone else (not linked) can only watch.
//   - Undo: the host, or the player whose action is the last event.
//   - Editing or deleting past events: host only.
// Turn order and amounts are checked by the engine on the phone before
// anything is sent (the database doesn't run the engine).

export const NOT_YOURS = "You can only act for your own seat";

// Limits shared with supabase/migrations/0002_hardening.sql.
export const MAX_EVENT_BYTES = 8192;
export const MAX_EVENTS_PER_ROOM = 20000;
export const MAX_ID_LENGTH = 64;
const EVENT_TYPES = new Set<string>([
  "game_created", "player_joined", "player_avatar", "seats_swapped", "rebuy", "player_left", "player_sat_out", "player_returned",
  "hand_started", "action", "hand_fast_entry", "pot_awarded", "game_ended",
]);

/** Shape checks the server makes on every stored event. */
export function eventRefusal(event: unknown): string | null {
  if (typeof event !== "object" || event === null || Array.isArray(event)) return "Each event must be an object";
  const e = event as { type?: unknown; id?: unknown };
  if (typeof e.type !== "string" || !EVENT_TYPES.has(e.type)) return "Unknown event type";
  if (typeof e.id !== "string" || e.id.length < 1 || e.id.length > MAX_ID_LENGTH) {
    return "Each event needs an id of 1 to 64 characters";
  }
  if (new TextEncoder().encode(JSON.stringify(event)).length > MAX_EVENT_BYTES) return "That event is too large";
  return null;
}

/** Who the server records as having entered an event. */
export function enteredBy(member: Member): PlayerId | "host" | undefined {
  return member.isHost ? "host" : (member.playerId ?? undefined);
}
export const HOST_ONLY = "Only the host can do that";
export const WATCHING = "Pick which player you are to take part";

export function appendRefusal(member: Member | undefined, event: GameEvent): string | null {
  if (!member) return "You're not in this game";
  if (member.isHost) return null;
  if (!member.playerId) return WATCHING;
  if (event.type !== "action" && event.type !== "player_avatar") return HOST_ONLY;
  if (event.playerId !== member.playerId) return NOT_YOURS;
  return null;
}

export function undoRefusal(member: Member | undefined, last: GameEvent | undefined): string | null {
  if (!member) return "You're not in this game";
  if (!last) return "Nothing to undo";
  if (last.type === "game_created") return "Nothing to undo";
  if (member.isHost) return null;
  if ((last.type === "action" || last.type === "player_avatar") && member.playerId && last.playerId === member.playerId) {
    return null;
  }
  return "Only the host can undo that";
}

export function replaceRefusal(member: Member | undefined): string | null {
  if (!member) return "You're not in this game";
  return member.isHost ? null : HOST_ONLY;
}

/** What this phone may do, for showing or hiding controls. */
export function capabilities(member: Member | undefined, events: readonly GameEvent[]) {
  return {
    host: !!member?.isHost,
    actFor: (playerId: PlayerId) => !!member && (member.isHost || member.playerId === playerId),
    undo: undoRefusal(member, events[events.length - 1]) === null,
  };
}

// ── Who's host ──
// There's always exactly one host. The host can hand over to another phone
// at any time. If the host's phone goes quiet (dead battery, no signal,
// browser closed), every phone shows a banner after HOST_LOST_AFTER seconds,
// and CLAIM_WAIT seconds later anyone in the room can take over. The server
// only allows a claim once the host has been silent for SERVER_CLAIM_AFTER
// seconds (a little less than the phones wait, so a phone that offers the
// button is never refused because of timing). Mirrored in
// supabase/migrations/0004_host_handover.sql.

/** How often each phone says "still here". */
export const HEARTBEAT_SECONDS = 10;
/** Silent this long = connection lost (two missed heartbeats plus slack). */
export const HOST_LOST_AFTER = 25;
/** How long the "connection lost" banner shows before anyone can claim. */
export const CLAIM_WAIT = 30;
export const CLAIM_AFTER = HOST_LOST_AFTER + CLAIM_WAIT;
export const SERVER_CLAIM_AFTER = 50;
export const HOST_BACK = "The host's phone is connected again";
// A phone that says it's going to sleep (screen locked, app in the
// background) is probably still at the table, so others wait longer before
// taking over. A phone that just vanishes (dead battery, no signal, closed)
// sends nothing and gets the short wait above.
export const AWAY_CLAIM_AFTER = 300;
export const SERVER_AWAY_CLAIM_AFTER = 290;
export const HOST_ASLEEP = "The host's phone is only locked. Anyone can take over after 5 minutes.";

// Shared games are deleted after this many days with nobody opening them.
export const ROOM_EXPIRY_DAYS = 14;
// A phone can host this many unfinished shared games at once.
export const MAX_OPEN_HOSTED = 5;
export const TOO_MANY_GAMES =
  "You're already hosting 5 unfinished shared games. End one (or delete it under Phones & seats) first.";
export const ROOM_GONE = "This game was deleted, or expired after 14 days with nobody opening it.";

/** Seconds the host must have been silent before anyone may claim. */
export function claimAfter(host: Member, server = false): number {
  if (host.away) return server ? SERVER_AWAY_CLAIM_AFTER : AWAY_CLAIM_AFTER;
  return server ? SERVER_CLAIM_AFTER : CLAIM_AFTER;
}

export function transferRefusal(member: Member | undefined, target: Member | undefined): string | null {
  if (!member) return "You're not in this game";
  if (!member.isHost) return HOST_ONLY;
  if (!target) return "That phone isn't in this game";
  if (target.uid === member.uid) return "You're already the host";
  return null;
}

/** `members` must have fresh seenAgo values (from the server's clock). */
export function claimHostRefusal(member: Member | undefined, members: readonly Member[]): string | null {
  if (!member) return "You're not in this game";
  if (member.isHost) return "You're already the host";
  const host = members.find((m) => m.isHost);
  if (host && host.seenAgo < claimAfter(host, true)) return host.away ? HOST_ASLEEP : HOST_BACK;
  return null;
}

export function deleteRefusal(member: Member | undefined): string | null {
  if (!member) return "You're not in this game";
  return member.isHost ? null : HOST_ONLY;
}
