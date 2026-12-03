import { describe, it, expect } from "vitest";
import type { GameEvent } from "../../engine/types";
import type { Member } from "../types";
import { appendRefusal, eventRefusal, undoRefusal } from "../rules";

const look = (playerId: string): GameEvent => ({ type: "player_avatar", id: `l-${playerId}`, at: 0, playerId, avatar: { color: "teal" } });
const me: Member = { uid: "u1", isHost: false, playerId: "a", seenAgo: 0, away: false };
const watcher: Member = { ...me, playerId: null };

describe("avatar rules", () => {
  it("is a known event type", () => {
    expect(eventRefusal(look("a"))).toBeNull();
  });
  it("a player's phone may change and undo only its own avatar", () => {
    expect(appendRefusal(me, look("a"))).toBeNull();
    expect(appendRefusal(me, look("b"))).not.toBeNull();
    expect(appendRefusal(watcher, look("a"))).not.toBeNull();
    expect(undoRefusal(me, look("a"))).toBeNull();
    expect(undoRefusal(me, look("b"))).not.toBeNull();
  });
});
