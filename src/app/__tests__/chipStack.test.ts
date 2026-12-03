import { describe, it, expect } from "vitest";
import { chipsFor, chipsForBet, MAX_CHIPS } from "../components/ChipStack";

describe("chip stacks", () => {
  it("sizes stacks against the buy-in", () => {
    expect(chipsFor(0, 1000)).toBe(0);
    expect(chipsFor(5, 1000)).toBe(1); // any chips at all show one
    expect(chipsFor(1000, 1000)).toBe(3);
    expect(chipsFor(2000, 1000)).toBe(6);
    expect(chipsFor(100000, 1000)).toBe(MAX_CHIPS);
    expect(chipsFor(500, 0)).toBe(1);
  });
});

describe("bet chips", () => {
  it("sizes bets against the big blind", () => {
    expect(chipsForBet(0, 25)).toBe(0);
    expect(chipsForBet(25, 25)).toBe(1);
    expect(chipsForBet(75, 25)).toBe(2);
    expect(chipsForBet(250, 25)).toBe(3);
    expect(chipsForBet(625, 25)).toBe(4);
    expect(chipsForBet(5000, 25)).toBe(5);
  });
});
