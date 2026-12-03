import { describe, it, expect } from "vitest";
import { awardDragonPot } from "../award";
import { describeLog } from "../describe";
import { ev, join, start, fast, run, rejection, stacks } from "./helpers";

const UNIT = 5;
const dragon = () =>
  ev({ type: "game_created", config: { smallBlind: 10, bigBlind: 25, unit: UNIT, currency: "USD", maxSeats: 10, variant: "dragon" } });
// Button on c, so seat order (left of the button) is a, b, c.
const three = () => [dragon(), join("a", 1), join("b", 2), join("c", 3), start(3)];
const showdown = (each: number) =>
  fast([
    { playerId: "a", contributed: each, folded: false },
    { playerId: "b", contributed: each, folded: false },
    { playerId: "c", contributed: each, folded: false },
  ]);
const boards = (b1: string[], b2: string[], bj: string[], potIndex = 0) =>
  ev({ type: "pot_awarded", potIndex, winners: [...new Set([...b1, ...b2, ...bj])], boards: [b1, b2, bj] });

describe("awardDragonPot", () => {
  const pot = { amount: 600, eligible: ["a", "b", "c"] };
  it("gives each board a third", () => {
    expect(awardDragonPot(pot, [["a"], ["b"], ["c"]], ["a", "b", "c"], UNIT)).toEqual({ a: 200, b: 200, c: 200 });
    expect(awardDragonPot(pot, [["a"], ["a"], ["c"]], ["a", "b", "c"], UNIT)).toEqual({ a: 400, c: 200 });
    expect(awardDragonPot(pot, [["b"], ["b"], ["b"]], ["a", "b", "c"], UNIT)).toEqual({ b: 600 });
  });
  it("splits a tied board's third", () => {
    expect(awardDragonPot(pot, [["a", "b"], ["c"], ["c"]], ["a", "b", "c"], UNIT)).toEqual({ a: 100, b: 100, c: 400 });
  });
  it("odd chips go to winners in seat order from left of the button", () => {
    // $6.10 = 122 units: thirds of 40 units, 2 left over.
    const odd = { amount: 610, eligible: ["a", "b", "c"] };
    expect(awardDragonPot(odd, [["c"], ["b"], ["c"]], ["a", "b", "c"], UNIT)).toEqual({ b: 205, c: 405 });
    // Board 1 tied (20 units each); the 2 leftover units go to a, then b.
    expect(awardDragonPot(odd, [["a", "c"], ["b"], ["c"]], ["a", "b", "c"], UNIT)).toEqual({ a: 105, b: 205, c: 300 });
  });
  it("rejects missing, duplicate or ineligible winners", () => {
    expect(() => awardDragonPot(pot, [["a"], ["b"]], ["a", "b", "c"], UNIT)).toThrow("all three");
    expect(() => awardDragonPot(pot, [["a"], [], ["c"]], ["a", "b", "c"], UNIT)).toThrow("Board 2");
    expect(() => awardDragonPot(pot, [["a", "a"], ["b"], ["c"]], ["a", "b", "c"], UNIT)).toThrow("Duplicate");
    expect(() => awardDragonPot({ amount: 600, eligible: ["b", "c"] }, [["a"], ["b"], ["c"]], ["a", "b", "c"], UNIT)).toThrow("eligible");
  });
});

describe("Dragon games", () => {
  it("awards each pot by board and logs who won what", () => {
    const events = [...three(), showdown(200), boards(["a"], ["c"], ["a", "b"])];
    const s = run(events);
    // 600 pot: a 200 (board 1) + 100 (half of blackjack), b 100, c 200.
    expect(stacks(s)).toEqual({ a: 1100, b: 900, c: 1000 });
    expect(s.hand!.awards[0]!.boards).toEqual([["a"], ["c"], ["a", "b"]]);
    const text = describeLog(events).entries.flatMap((e) => e.lines.map((l) => l.text)).join("\n");
    expect(text).toContain("Blackjack: A and B");
  });

  it("needs board winners, and Hold'em games refuse them", () => {
    expect(rejection([...three(), showdown(200), ev({ type: "pot_awarded", potIndex: 0, winners: ["a"] })])).toContain("each board");
    const holdem = run([
      ev({ type: "game_created", config: { smallBlind: 10, bigBlind: 25, unit: UNIT, currency: "USD", maxSeats: 10 } }),
      join("a", 1), join("b", 2), join("c", 3), start(3), showdown(200), ev({ type: "pot_awarded", potIndex: 0, winners: ["a"] }),
    ]);
    expect(holdem.players.a!.stack).toBe(1400);
    expect(
      rejection([
        ev({ type: "game_created", config: { smallBlind: 10, bigBlind: 25, unit: UNIT, currency: "USD", maxSeats: 10 } }),
        join("a", 1), join("b", 2), join("c", 3), start(3), showdown(200), boards(["a"], ["b"], ["c"]),
      ]),
    ).toContain("Only Dragon");
  });

  it("a pot only one player can win goes to them whole", () => {
    const s = run([
      ...three(),
      fast([
        { playerId: "a", contributed: 10, folded: true },
        { playerId: "b", contributed: 25, folded: true },
        { playerId: "c", contributed: 25, folded: false },
      ]),
    ]);
    expect(s.hand!.phase).toBe("complete");
    expect(stacks(s)).toEqual({ a: 990, b: 975, c: 1035 });
  });

  it("splits side pots by board too", () => {
    // a is all-in for 100; b and c put in 300. Main 300 (a, b, c), side 400 (b, c).
    const done = run([
      dragon(), join("a", 1, 100), join("b", 2), join("c", 3), start(3),
      fast([
        { playerId: "a", contributed: 100, folded: false },
        { playerId: "b", contributed: 300, folded: false },
        { playerId: "c", contributed: 300, folded: false },
      ]),
      // Side pot first: 80 units, thirds of 26 with 2 left over (to b, then c).
      boards(["b"], ["b"], ["c"], 1),
      // Main pot: a scoops all three boards.
      boards(["a"], ["a"], ["a"]),
    ]);
    expect(stacks(done)).toEqual({ a: 300, b: 965, c: 835 });
  });
});
