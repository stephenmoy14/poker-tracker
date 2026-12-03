import type { PlayerId } from "../engine/types";

// Quick reactions a player can send from their phone. A fixed set, so there's
// nothing to moderate; anything else arriving over the wire is ignored.
export const EMOTES = ["👍", "👏", "😂", "😬", "😮", "🔥", "🤔", "💀"] as const;

/** How long an emote stays over a seat. */
export const EMOTE_MS = 3000;
/** Minimum gap between one phone's emotes. */
export const EMOTE_COOLDOWN_MS = 1500;

export const isEmote = (s: unknown): s is (typeof EMOTES)[number] =>
  typeof s === "string" && (EMOTES as readonly string[]).includes(s);

/** The emote showing over each seat; `id` changes so the same emoji twice animates again. */
export type ShownEmotes = Record<PlayerId, { id: number; emoji: string }>;
