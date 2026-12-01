import { describe, expect, it } from "vitest";
import { AVATAR_COLORS, avatarColor, avatarOf } from "./avatar";

describe("avatar", () => {
  it("gives the same seed the same colour, whatever the case or spaces", () => {
    expect(avatarColor("Acme Corp")).toBe(avatarColor("  acme corp "));
    expect(AVATAR_COLORS).toContain(avatarColor("u_123"));
  });

  it("spreads different seeds over the palette", () => {
    const seen = new Set(["a1", "b2", "c3", "d4", "e5", "f6", "g7", "h8", "i9", "j10"].map(avatarColor));
    expect(seen.size).toBeGreaterThan(2);
  });

  it("pairs initials with the colour", () => {
    expect(avatarOf("Dana Ruiz", "lead-1")).toEqual({ initials: "DR", color: avatarColor("lead-1") });
    expect(avatarOf("Priya")).toEqual({ initials: "P", color: avatarColor("Priya") });
  });
});
