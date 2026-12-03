import { describe, expect, it } from "vitest";
import { matchWords } from "./search";

describe("search matching", () => {
  it("finds items whose words start with what was typed", () => {
    expect(matchWords("install Adminer Database management", "adminer")).toBeGreaterThan(0);
    expect(matchWords("install Adminer Database management", "data")).toBeGreaterThan(0);
    expect(matchWords("machine Home Assistant 100 pve-home 192.168.1.45", "192.168")).toBeGreaterThan(0);
    expect(matchWords("machine Home Assistant 100 pve-home", "home ass")).toBeGreaterThan(0);
    expect(matchWords("install Pi-hole Block ads", "pi-hole")).toBeGreaterThan(0);
    expect(matchWords("install Pi-hole Block ads", "pihole")).toBeGreaterThan(0);
  });

  it("doesn't match letters scattered through other names", () => {
    expect(matchWords("install MineOS Minecraft server", "adminer")).toBe(0);
    expect(matchWords("install Swing Music", "adminer")).toBe(0);
  });

  it("ranks a match early in the name above a later one", () => {
    expect(matchWords("install Adminer tool", "adminer")).toBeGreaterThan(matchWords("install Some long tagline that mentions adminer", "adminer"));
  });

  it("shows everything for an empty search", () => {
    expect(matchWords("anything", "  ")).toBe(1);
  });
});
