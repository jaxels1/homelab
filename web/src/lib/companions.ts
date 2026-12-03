import type { CatalogApp } from "./catalog";

/** App names that are also everyday words, so a description using the word doesn't mean the app. */
const ORDINARY = new Set(["maybe", "sure", "lucky", "files", "memos", "hugo", "glances", "firefly", "medusa", "hermes"]);

const plain = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, "");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Other apps this one names in its own words, like Bazarr naming Sonarr and Radarr: usually
 * the apps it works with or needs. Each name once, built-in apps first, at most four.
 */
export function companions(app: CatalogApp, all: CatalogApp[]): CatalogApp[] {
  const text = `${app.tagline} ${app.description}`;
  const self = plain(app.name);
  const seen = new Set<string>([self]);
  const out: CatalogApp[] = [];
  for (const a of all) {
    const key = plain(a.name);
    if (seen.has(key) || key.length < 4 || ORDINARY.has(key)) continue;
    // A variant of the same app ("Plex (Nvidia GPU)", "MongoDB 4") isn't a companion of it.
    if (self.startsWith(key) && /^(nvidia|nvidiagpu|\d+)$/.test(self.slice(key.length))) continue;
    // Whole word, same capitals: "Plex" in "your Plex server", not "complex".
    if (!new RegExp(`(^|[^A-Za-z0-9])${escape(a.name)}($|[^A-Za-z0-9])`).test(text)) continue;
    seen.add(key);
    out.push(a);
    if (out.length === 4) break;
  }
  return out;
}
