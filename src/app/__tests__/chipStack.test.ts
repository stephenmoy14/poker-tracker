import { describe, it, expect } from "vitest";
import { chipsFor, MAX_CHIPS } from "../components/ChipStack";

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
