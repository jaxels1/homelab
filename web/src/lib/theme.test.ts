import { describe, expect, it } from "vitest";
import { ACCENTS, contrast, lightAccent, normalizeAppearance, themeVars, tooDark } from "./theme";

const look = (accent: string) => ({ accent, beam: "neutral" as const, mode: "dark" as const });

describe("theme", () => {
  it("keeps the hand-tuned shades for the original orange", () => {
    const v = themeVars(look("#f08a2c"));
    expect(v["--a-rgb"]).toBe("240, 138, 44");
    expect(v["--a-hi"]).toBe("#f59a45");
    expect(v["--a-ember"]).toBe("#e2551b");
    expect(v["--a-on"]).toBe("#18191b");
    expect(v["--al"]).toBe("#d46600");
  });

  it("picks readable text on every preset, in both modes", () => {
    for (const p of ACCENTS) {
      const v = themeVars(look(p.hex));
      expect(contrast(p.hex, v["--a-on"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v["--al"], v["--al-on"])).toBeGreaterThanOrEqual(4.5);
      expect(tooDark(p.hex)).toBe(false);
    }
  });

  it("darkens accents for light mode until they read on a pale card", () => {
    for (const p of ACCENTS) expect(contrast(lightAccent(p.hex), "#f4f4f6")).toBeGreaterThanOrEqual(3);
    expect(contrast(lightAccent("#fff176"), "#f4f4f6")).toBeGreaterThanOrEqual(3);
  });

  it("uses white text on a dark custom accent and flags it as hard to see", () => {
    expect(themeVars(look("#2a1a6e"))["--a-on"]).toBe("#ffffff");
    expect(tooDark("#2a1a6e")).toBe(true);
  });

  it("falls back to defaults for bad input", () => {
    expect(normalizeAppearance({ accent: "orange", beam: "disco" as never, mode: "neon" as never })).toEqual({ accent: "#f08a2c", beam: "neutral", mode: "dark" });
    expect(normalizeAppearance({ accent: "#52A8F4", beam: "off", mode: "system" })).toEqual({ accent: "#52a8f4", beam: "off", mode: "system" });
  });
});
