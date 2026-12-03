import { describe, it, expect } from "vitest";
import { MemoryHub } from "../memoryBackend";
import type { Emote } from "../types";

describe("emotes", () => {
  it("reach every phone in the room, including the sender, and only that room", () => {
    const hub = new MemoryHub();
    const a = hub.client("a");
    const b = hub.client("b");
    const seenA: Emote[] = [];
    const seenB: Emote[] = [];
    const seenOther: Emote[] = [];
    const offA = a.onEmote("r1", (e) => seenA.push(e));
    b.onEmote("r1", (e) => seenB.push(e));
    b.onEmote("r2", (e) => seenOther.push(e));
    a.sendEmote("r1", { playerId: "p1", emoji: "🔥" });
    expect(seenA).toEqual([{ playerId: "p1", emoji: "🔥" }]);
    expect(seenB).toEqual([{ playerId: "p1", emoji: "🔥" }]);
    expect(seenOther).toEqual([]);
    offA();
    b.sendEmote("r1", { playerId: "p2", emoji: "😂" });
    expect(seenA.length).toBe(1);
    expect(seenB.length).toBe(2);
  });
});
