import { describe, expect, it } from "vitest";
import { ACCENTS, contrast, normalizeAppearance, themeVars, tooDark } from "./theme";

describe("theme", () => {
  it("keeps the hand-tuned shades for the original orange", () => {
    const v = themeVars({ accent: "#f08a2c", beam: "neutral" });
    expect(v["--accent-rgb"]).toBe("240, 138, 44");
    expect(v["--accent-hi"]).toBe("#f59a45");
    expect(v["--ember"]).toBe("#e2551b");
    expect(v["--on-accent"]).toBe("#18191b");
  });

  it("picks readable text on every preset", () => {
    for (const p of ACCENTS) {
      const v = themeVars({ accent: p.hex, beam: "neutral" });
      expect(contrast(p.hex, v["--on-accent"])).toBeGreaterThanOrEqual(4.5);
      expect(tooDark(p.hex)).toBe(false);
    }
  });

  it("uses white text on a dark custom accent and flags it as hard to see", () => {
    const v = themeVars({ accent: "#2a1a6e", beam: "neutral" });
    expect(v["--on-accent"]).toBe("#ffffff");
    expect(tooDark("#2a1a6e")).toBe(true);
  });

  it("falls back to defaults for bad input", () => {
    expect(normalizeAppearance({ accent: "orange", beam: "disco" as never })).toEqual({ accent: "#f08a2c", beam: "neutral" });
    expect(normalizeAppearance({ accent: "#52A8F4", beam: "off" })).toEqual({ accent: "#52a8f4", beam: "off" });
  });
});
