import type { Avatar, GameState, PlayerId } from "./types";

// Avatars are cosmetic: a colour plus an optional emoji (no emoji = the
// player's initials). Colours are names, not hex, so the app can pick shades
// that work in light and dark mode. Mirrored loosely by the database, which
// only checks event size.

export const AVATAR_COLORS = [
  "red", "orange", "amber", "lime", "green", "teal", "sky", "blue", "violet", "pink", "brown", "slate",
] as const;
export type AvatarColor = (typeof AVATAR_COLORS)[number];

/** UTF-16 units: room for flags, skin tones and joined emoji, not for text. */
export const MAX_AVATAR_EMOJI = 16;

export function assertValidAvatar(a: Avatar): void {
  if (typeof a !== "object" || a === null) throw new Error("An avatar needs a colour");
  if (!(AVATAR_COLORS as readonly string[]).includes(a.color)) throw new Error("Pick one of the avatar colours");
  if (a.emoji !== undefined) {
    if (typeof a.emoji !== "string" || !a.emoji.trim()) throw new Error("Pick an emoji or use initials");
    if (a.emoji.length > MAX_AVATAR_EMOJI) throw new Error("That avatar is too long; pick a single emoji");
  }
}

/** "Ann Lee" → "AL", "ann" → "AN", "" → "?". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const chars = (w: string) => Array.from(w);
  const text = words.length > 1 ? chars(words[0]!)[0]! + chars(words[words.length - 1]!)[0]! : chars(words[0]!).slice(0, 2).join("");
  return text.toUpperCase();
}

/** A stable colour for players who never picked one (older games). */
export function colorFor(id: PlayerId): AvatarColor {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

/** What to draw for a player: their pick, or initials on a stable colour. */
export function avatarOf(player: { id: PlayerId; avatar?: Avatar }): Avatar {
  return player.avatar ?? { color: colorFor(player.id) };
}

/** Starting look for someone new: initials on a colour nobody at the table has yet. */
export function defaultAvatar(state: GameState | null): Avatar {
  const used = new Set(
    Object.values(state?.players ?? {})
      .filter((p) => p.status !== "left")
      .map((p) => avatarOf(p).color),
  );
  const free = AVATAR_COLORS.filter((c) => !used.has(c));
  const pool = free.length > 0 ? free : AVATAR_COLORS;
  return { color: pool[Math.floor(Math.random() * pool.length)]! };
}
