import { describe, it, expect } from "vitest";
import { avatarOf, colorFor, defaultAvatar, initials } from "../avatar";
import { create, join, start, call, ev, run, rejection } from "./helpers";

const look = (playerId: string, color = "teal", emoji?: string) =>
  ev({ type: "player_avatar", playerId, avatar: emoji ? { color, emoji } : { color } });

describe("avatars", () => {
  it("player_joined can carry an avatar; without one, a stable colour is used", () => {
    const withLook = ev({ type: "player_joined", playerId: "a", name: "Ann", seat: 1, buyIn: 1000, avatar: { color: "red", emoji: "🦊" } });
    const s = run([create(), withLook, join("b", 2)]);
    expect(s.players.a!.avatar).toEqual({ color: "red", emoji: "🦊" });
    expect(s.players.b!.avatar).toBeUndefined();
    expect(avatarOf(s.players.b!)).toEqual({ color: colorFor("b") });
  });

  it("player_avatar changes a look at any time, even mid-hand", () => {
    const s = run([create(), join("a", 1), join("b", 2), start(2), look("a", "blue", "♠️"), call("b")]);
    expect(s.players.a!.avatar).toEqual({ color: "blue", emoji: "♠️" });
    expect(run([create(), join("a", 1), look("a", "pink")]).players.a!.avatar).toEqual({ color: "pink" });
  });

  it("rejects unknown colours, blank or long emoji and unknown players", () => {
    expect(rejection([create(), join("a", 1), look("a", "chartreuse")])).toContain("colours");
    expect(rejection([create(), join("a", 1), look("a", "red", " ")])).toContain("emoji");
    expect(rejection([create(), join("a", 1), look("a", "red", "x".repeat(17))])).toContain("too long");
    expect(rejection([create(), look("zz", "red")])).toContain("No player");
  });

  it("initials", () => {
    expect(initials("Ann Lee")).toBe("AL");
    expect(initials("  bo ")).toBe("BO");
    expect(initials("Jo Ann Smith")).toBe("JS");
    expect(initials("")).toBe("?");
  });

  it("defaultAvatar picks a colour nobody seated has", () => {
    const s = run([create(), join("a", 1), look("a", "red")]);
    for (let i = 0; i < 20; i++) expect(defaultAvatar(s).color).not.toBe("red");
    expect(defaultAvatar(null).emoji).toBeUndefined();
  });
});
