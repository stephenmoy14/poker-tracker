// A little stack of chips beside each player's amount, so you can see at a
// glance who's deep and who's short. Purely visual: the number next to it is
// the real stack.

/** Most chips drawn in one stack. */
export const MAX_CHIPS = 8;

/**
 * How many chips to draw. A standard buy-in shows 3, double shows 6, and it
 * tops out at MAX_CHIPS. Any chips at all show at least one; none shows none.
 */
export function chipsFor(stack: number, buyIn: number): number {
  if (stack <= 0) return 0;
  if (buyIn <= 0) return 1;
  return Math.min(MAX_CHIPS, Math.max(1, Math.round((stack / buyIn) * 3)));
}

const COLORS = ["#c62828", "#1e5fbf", "#2e7d32", "#222"];

/**
 * Chips for a bet on the felt: 1 up to a big blind, then 2 (≤3 BB),
 * 3 (≤10 BB), 4 (≤25 BB) and 5 for anything bigger.
 */
export function chipsForBet(amount: number, bigBlind: number): number {
  if (amount <= 0) return 0;
  const bb = amount / Math.max(1, bigBlind);
  return bb <= 1 ? 1 : bb <= 3 ? 2 : bb <= 10 ? 3 : bb <= 25 ? 4 : 5;
}

/** A player's stack beside their amount, sized against the buy-in. */
export function ChipStack({ stack, buyIn }: { stack: number; buyIn: number }) {
  return <Chips count={chipsFor(stack, buyIn)} />;
}

/** A bet on the felt, sized against the big blind. */
export function BetChips({ amount, bigBlind }: { amount: number; bigBlind: number }) {
  return <Chips count={chipsForBet(amount, bigBlind)} />;
}

function Chips({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span className="chip-stack" style={{ height: 6 + (count - 1) * 2 }} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="stack-chip" style={{ bottom: i * 2, background: COLORS[i % COLORS.length] }} />
      ))}
    </span>
  );
}
