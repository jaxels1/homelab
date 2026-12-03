import https from "node:https";
import { parse } from "yaml";
import type { CatalogApp, Category } from "@/lib/catalog";

/**
 * Apps from the CasaOS app store (github.com/IceWhaleTech/CasaOS-AppStore, Apache 2.0). Each app there is one
 * Docker Compose file with an x-casaos section describing it. The dashboard reads those descriptions to list the
 * apps; installing one runs its compose file in a container of its own (see the helper's __casaos entry), downloaded
 * by the container itself from the same fixed address.
 */

export const STORE_REPO = "IceWhaleTech/CasaOS-AppStore";
export const STORE_RAW = `https://raw.githubusercontent.com/${STORE_REPO}/main/Apps`;
const LIST_URL = `https://api.github.com/repos/${STORE_REPO}/contents/Apps?ref=main`;
const FRESH = 12 * 60 * 60 * 1000;

/** Folder names in the store, as used in its paths. Also what the helper accepts. */
export const STORE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The dashboard's id for a store app: lowercase, so it fits Proxmox tags and the helper's app ids. */
export const storeId = (key: string) => `casaos-${key.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}`.slice(0, 41);

/** Markdown from store tips, as plain text: links keep their words, marks go. */
export function plain(md: string): string {
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

type Text = Record<string, string> | string | undefined;
/** English text from a CasaOS translation map (keys are en_us or en_US). */
function en(t: Text): string {
  if (!t) return "";
  if (typeof t === "string") return t.trim();
  const k = Object.keys(t).find((x) => x.toLowerCase() === "en_us");
  return (k ? t[k] : "").trim();
}

const CATEGORY: Record<string, Category> = {
  media: "media",
  "media server": "media",
  downloader: "media",
  photography: "media",
  music: "media",
  video: "media",
  cloud: "nas",
  backup: "nas",
  "file sync": "nas",
  storage: "nas",
  network: "network",
  networking: "network",
  security: "network",
  "network tools": "network",
  gaming: "gaming",
  games: "gaming",
  ai: "ai",
  developer: "developer",
};

/** The first number in a CasaOS port such as "8080" or 8080. */
const portOf = (v: unknown) => {
  const n = Number(String(v ?? "").match(/\d+/)?.[0]);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : undefined;
};

const r = (cores: number, memoryMB: number, diskGB: number) => ({ cores, memoryMB, diskGB });

/**
 * Starting sizes for a store app. Most are small web tools; AI apps load models, media apps transcode,
 * and apps that bring their own database (several services) need room for it. Exported for tests.
 */
export function storeSizes(category: string, services: number): CatalogApp["resources"] {
  if (category === "ai") return { light: r(2, 2048, 16), standard: r(4, 4096, 32), heavy: r(8, 8192, 64) };
  if (category === "media" || services > 2) return { light: r(1, 1024, 8), standard: r(2, 2048, 16), heavy: r(4, 4096, 32) };
  return { light: r(1, 512, 8), standard: r(1, 1024, 8), heavy: r(2, 2048, 16) };
}

/** Store taglines that are wrong or say nothing to someone new, by store key. */
const TAGLINES: Record<string, string> = {
  Bazarr: "Finds and downloads subtitles for the shows and films in Sonarr and Radarr",
  Prowlarr: "Keeps one list of download sites for Sonarr, Radarr and the rest",
  Jackett: "Lets Sonarr and Radarr search torrent sites",
  Twingate: "Reach your network from anywhere without opening ports",
  FlareSolverr: "Gets past Cloudflare checks for Prowlarr and Jackett",
  RDTClient: "Sends torrents to Real-Debrid and downloads the results",
  EmulatorJS: "Play retro console games in your browser",
};

/**
 * A short line for the app card: a known fix, else the store's tagline cut to its first sentence,
 * else the description's first sentence. Exported for tests.
 */
export function tagline(key: string, raw: string, description: string | undefined): string {
  if (TAGLINES[key]) return TAGLINES[key];
  const first = (s: string, always = false) => {
    const t = s.trim().replace(/…$/, "");
    if (t.length <= 100 && !always) return t.replace(/\.$/, "");
    const m = /^(.{20,}?[.!?])(\s|$)/.exec(t);
    let cut = m ? m[1] : t;
    if (cut.length > 110) cut = cut.slice(0, 100).replace(/[\s,;:]+\S*$/, "") + "…";
    return cut.replace(/\.$/, "");
  };
  const shouting = (s: string) => s === s.toUpperCase() && /[A-Z]{4}/.test(s);
  const fromDesc = description ? first(description, true) : "";
  let line = raw.trim() && !shouting(raw) ? first(raw) : fromDesc;
  // Shouting with nothing better to use: read it as a sentence.
  if (!line && shouting(raw)) line = raw.charAt(0) + raw.slice(1).toLowerCase();
  return line || "From the CasaOS app store";
}

/**
 * One store app as a catalog entry, or null when it can't run here (not for PC-style CPUs, or no services).
 * Exported for tests.
 */
/** Store apps that only work alongside CasaOS or ZimaOS itself, so they'd do nothing here. */
const CASAOS_ONLY = new Set(["Gateway-go"]);

export function fromCompose(key: string, text: string): CatalogApp | null {
  if (CASAOS_ONLY.has(key)) return null;
  let doc: Record<string, unknown>;
  try {
    doc = parse(text, { maxAliasCount: 50 }) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!doc || typeof doc !== "object") return null;
  const x = (doc["x-casaos"] ?? {}) as Record<string, unknown>;
  const archs = x.architectures as string[] | undefined;
  if (Array.isArray(archs) && !archs.map(String).includes("amd64")) return null;
  const services = (doc.services ?? {}) as Record<string, Record<string, unknown>>;
  const main = services[String(x.main ?? "")] ?? Object.values(services)[0];
  if (!main) return null;

  const ports: CatalogApp["ports"] = [];
  for (const p of (main.ports as unknown[]) ?? []) {
    const published = typeof p === "object" && p ? portOf((p as Record<string, unknown>).published) : portOf(String(p).split(":").slice(-2, -1)[0] ?? p);
    const protocol = typeof p === "object" && p && (p as Record<string, unknown>).protocol === "udp" ? "udp" : /\/udp$/.test(String(p)) ? "udp" : "tcp";
    if (published && !ports.some((q) => q.port === published && q.protocol === protocol)) ports.push({ port: published, protocol, label: "App" });
  }
  const webPort = portOf(x.port_map);
  const scheme = String(x.scheme ?? "") === "https" ? "https" : "http";
  const index = typeof x.index === "string" && x.index.startsWith("/") && x.index !== "/" ? x.index : undefined;
  const title = en(x.title as Text) || key;
  const tips = en(((x.tips ?? {}) as Record<string, Text>).before_install);
  const icon = typeof x.icon === "string" && /^https:\/\//.test(x.icon) ? x.icon : undefined;
  const category = CATEGORY[String(x.category ?? "").toLowerCase()] ?? "home";
  // The first real paragraph of the description, without markdown headings or marks.
  const description = en(x.description as Text)
    .split(/\n\s*\n/)
    .map((p) => (/^\s*#/.test(p) ? p.replace(/^\s*#+[^\n]*\n?/, "") : p))
    .map(plain)
    .find((p) => p.length > 0);

  return {
    id: storeId(key),
    name: title,
    tagline: tagline(key, plain(en(x.tagline as Text)), description),
    description: description?.slice(0, 600) || title,
    category,
    icon: "box",
    iconUrl: icon,
    kind: "compose",
    source: "casaos",
    storeKey: key,
    ports,
    web: webPort ? { port: webPort, scheme, path: index } : undefined,
    resources: storeSizes(category, Object.keys(services).length),
    note: tips ? plain(tips).slice(0, 500) || undefined : undefined,
    website: typeof x.website === "string" && /^https?:\/\//.test(x.website) ? x.website : `https://github.com/${STORE_REPO}/tree/main/Apps/${key}`,
  };
}

function get(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve) => {
    const req = https.request(url, { headers: { "User-Agent": "home-dashboard", Accept: "application/vnd.github+json" }, timeout: 15000 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => {
        if (body.length < 2_000_000) body += c;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve({ status: 0, body: "" }));
    req.end();
  });
}

type Cache = { at: number; apps: CatalogApp[]; loading?: Promise<CatalogApp[]> };
const cache: Cache = ((globalThis as unknown as { __casaStore?: Cache }).__casaStore ??= { at: 0, apps: [] });

async function load(): Promise<CatalogApp[]> {
  const list = await get(LIST_URL);
  if (list.status !== 200) throw new Error(`the store list answered ${list.status || "nothing"}`);
  const keys = (JSON.parse(list.body) as { name: string; type: string }[]).filter((e) => e.type === "dir" && STORE_KEY.test(e.name)).map((e) => e.name);
  const apps: CatalogApp[] = [];
  // A few at a time, to be kind to GitHub.
  for (let i = 0; i < keys.length; i += 8) {
    const batch = await Promise.all(keys.slice(i, i + 8).map(async (k) => {
      const r = await get(`${STORE_RAW}/${k}/docker-compose.yml`);
      return r.status === 200 ? fromCompose(k, r.body) : null;
    }));
    for (const a of batch) if (a) apps.push(a);
  }
  return apps.sort((a, b) => a.name.localeCompare(b.name));
}

/** The store's apps, refreshed twice a day. An empty list when it can't be reached (the built-in apps still work). */
export async function storeApps(): Promise<{ apps: CatalogApp[]; error?: string }> {
  if (cache.apps.length && Date.now() - cache.at < FRESH) return { apps: cache.apps };
  try {
    cache.loading ??= load().finally(() => (cache.loading = undefined));
    const apps = await cache.loading;
    cache.apps = apps;
    cache.at = Date.now();
    return { apps };
  } catch (e) {
    // Keep showing the last list; try again in ten minutes.
    cache.at = Date.now() - FRESH + 10 * 60 * 1000;
    return { apps: cache.apps, error: `Couldn't reach the CasaOS app store: ${(e as Error).message}.` };
  }
}

/** A store app by id, loading the list if needed. */
export async function findStoreApp(id: string): Promise<CatalogApp | undefined> {
  if (!id.startsWith("casaos-")) return undefined;
  return (await storeApps()).apps.find((a) => a.id === id);
}

/** A store app from the last list, without waiting: for naming apps that are already installed. */
export function cachedStoreApp(id: string): CatalogApp | undefined {
  if (!id.startsWith("casaos-")) return undefined;
  if (!cache.apps.length && !cache.loading) void storeApps();
  return cache.apps.find((a) => a.id === id);
}
