import type { Cents, PlayerId, Pot } from "./types";
import { assertValidAmount } from "./money";

/**
 * Divides `amount` evenly between `winners` in whole units. Leftover units are
 * dealt out one at a time, starting with the first winner in `seatOrder`
 * (which must start left of the button).
 */
export function splitPot(
  amount: Cents,
  winners: readonly PlayerId[],
  seatOrder: readonly PlayerId[],
  unit: Cents,
): Record<PlayerId, Cents> {
  assertValidAmount(amount, unit, "Pot");
  if (winners.length === 0) throw new Error("A pot needs at least one winner");
  const winnerSet = new Set(winners);
  if (winnerSet.size !== winners.length) throw new Error("Duplicate winner");
  for (const w of winners) {
    if (!seatOrder.includes(w)) throw new Error(`Winner ${w} is not seated in this hand`);
  }

  const ordered = seatOrder.filter((id) => winnerSet.has(id));
  const units = amount / unit;
  const base = Math.floor(units / ordered.length);
  const leftover = units % ordered.length;

  const payouts: Record<PlayerId, Cents> = {};
  ordered.forEach((id, i) => {
    payouts[id] = (base + (i < leftover ? 1 : 0)) * unit;
  });
  return payouts;
}

/** Like splitPot, but rejects winners who aren't eligible for this pot. */
export function awardPot(
  pot: Pot,
  winners: readonly PlayerId[],
  seatOrder: readonly PlayerId[],
  unit: Cents,
): Record<PlayerId, Cents> {
  for (const w of winners) {
    if (!pot.eligible.includes(w)) throw new Error(`${w} is not eligible for this pot`);
  }
  return splitPot(pot.amount, winners, seatOrder, unit);
}

// ───────────── Dragon ─────────────

/** The three ways a Dragon pot is split, in order. */
export const DRAGON_BOARDS = ["Board 1", "Board 2", "Blackjack"] as const;

/**
 * Dragon: the pot is cut into three equal thirds, one per board, and each
 * third is split between that board's winners (who may win several boards).
 * Odd chips, from cutting the pot in three or from a tie on a board, go one
 * at a time to the winners in seat order starting left of the button.
 */
export function awardDragonPot(
  pot: Pot,
  boards: readonly (readonly PlayerId[])[],
  seatOrder: readonly PlayerId[],
  unit: Cents,
): Record<PlayerId, Cents> {
  assertValidAmount(pot.amount, unit, "Pot");
  if (boards.length !== DRAGON_BOARDS.length) throw new Error("Pick winners for all three boards");
  boards.forEach((board, i) => {
    if (board.length === 0) throw new Error(`Pick a winner for ${DRAGON_BOARDS[i]}`);
    if (new Set(board).size !== board.length) throw new Error(`Duplicate winner on ${DRAGON_BOARDS[i]}`);
    for (const w of board) {
      if (!seatOrder.includes(w)) throw new Error(`Winner ${w} is not seated in this hand`);
      if (!pot.eligible.includes(w)) throw new Error(`${w} is not eligible for this pot`);
    }
  });

  const payouts: Record<PlayerId, Cents> = {};
  const add = (id: PlayerId, amount: Cents) => (payouts[id] = (payouts[id] ?? 0) + amount);
  const third = Math.floor(pot.amount / unit / 3);
  let leftover = pot.amount / unit - third * 3;
  for (const board of boards) {
    if (third === 0) break;
    for (const [id, amount] of Object.entries(splitPot(third * unit, board, seatOrder, unit))) add(id, amount);
  }
  const everyone = seatOrder.filter((id) => boards.some((b) => b.includes(id)));
  for (let i = 0; leftover > 0; i++, leftover--) add(everyone[i % everyone.length]!, unit);
  for (const id of everyone) payouts[id] ??= 0;
  return payouts;
}
