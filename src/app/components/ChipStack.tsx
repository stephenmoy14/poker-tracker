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

export function ChipStack({ stack, buyIn }: { stack: number; buyIn: number }) {
  const n = chipsFor(stack, buyIn);
  if (n === 0) return null;
  return (
    <span className="chip-stack" style={{ height: 6 + (n - 1) * 2 }} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="stack-chip" style={{ bottom: i * 2, background: COLORS[i % COLORS.length] }} />
      ))}
    </span>
  );
}
