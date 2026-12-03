import { describe, expect, it } from "vitest";
import type { CatalogApp } from "./catalog";
import { companions } from "./companions";

const app = (name: string, description = "", tagline = "") => ({ id: name.toLowerCase(), name, tagline, description }) as CatalogApp;

describe("companions", () => {
  const all = [app("Sonarr"), app("Radarr"), app("Plex"), app("Maybe"), app("Plex(Nvidia GPU)"), app("Emby"), app("Embystat")];

  it("finds apps named in the description, as whole words", () => {
    expect(companions(app("Bazarr", "A companion to Sonarr and Radarr."), all).map((a) => a.name)).toEqual(["Sonarr", "Radarr"]);
    expect(companions(app("X", "Handles complex setups."), all)).toEqual([]);
  });

  it("skips everyday words and variants of itself", () => {
    expect(companions(app("X", "Maybe you want Plex."), all).map((a) => a.name)).toEqual(["Plex"]);
    expect(companions(app("Plex(Nvidia GPU)", "Plex with hardware transcoding"), all)).toEqual([]);
    expect(companions(app("Embystat", "Statistics for Emby"), all).map((a) => a.name)).toEqual(["Emby"]);
  });
});
