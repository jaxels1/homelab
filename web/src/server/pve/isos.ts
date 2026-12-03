import https from "node:https";

/**
 * Find the newest stable installer for the NAS apps, so nobody has to hunt for a download link and paste it.
 * Both lookups read public pages: TrueNAS's download page links its current release, and SourceForge's "latest"
 * link for OpenMediaVault redirects to the newest ISO.
 */

export interface LatestIso {
  name: string;
  url: string;
  version: string;
}

const cache = new Map<string, { at: number; iso: LatestIso | null }>();
const FRESH = 6 * 60 * 60 * 1000;

function get(url: string, method: "GET" | "HEAD" = "GET"): Promise<{ status: number; location?: string; body: string }> {
  return new Promise((resolve) => {
    const req = https.request(url, { method, headers: { "User-Agent": "home-dashboard" }, timeout: 10000 }, (res) => {
      let body = "";
      res.on("data", (c) => {
        if (body.length < 4_000_000) body += c;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, body }));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve({ status: 0, body: "" }));
    req.end();
  });
}

const cmpVersion = (a: string, b: string) => {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

/**
 * The newest stable TrueNAS ISO linked from its download page. Betas, RCs and nightlies have letters in their
 * version, so they never match. Exported for tests.
 */
export function newestTrueNas(page: string): LatestIso | null {
  const rx = /https:\/\/(?:download|iso)\.sys\.truenas\.net\/(TrueNAS(?:-SCALE)?-[A-Za-z0-9]+)\/(\d+(?:\.\d+)+)\/(TrueNAS(?:-SCALE)?-\2\.iso)(?=["'\s<])/g;
  const found = [...page.matchAll(rx)].map((m) => ({ url: m[0], version: m[2], name: m[3] }));
  const best = found.sort((a, b) => cmpVersion(b.version, a.version))[0];
  return best ? { name: best.name, url: best.url, version: best.version } : null;
}

/** The ISO a SourceForge "latest" redirect points at, without the mirror's one-time query. Exported for tests. */
export function omvFromRedirect(location: string | undefined): LatestIso | null {
  const m = location ? /^https:\/\/downloads\.sourceforge\.net\/project\/openmediavault\/iso\/([\d.]+)\/(openmediavault_[\d.]+-amd64\.iso)/.exec(location) : null;
  return m ? { name: m[2], url: `https://downloads.sourceforge.net/project/openmediavault/iso/${m[1]}/${m[2]}`, version: m[1] } : null;
}

async function lookup(kind: "truenas" | "omv"): Promise<LatestIso | null> {
  if (kind === "truenas") {
    // The download page links the current release; the full file server listing is over 10 MB.
    let r = await get("https://www.truenas.com/download-truenas-scale/");
    if (r.status >= 300 && r.status < 400 && r.location) r = await get(new URL(r.location, "https://www.truenas.com/").href);
    return r.status === 200 ? newestTrueNas(r.body) : null;
  }
  const r = await get("https://sourceforge.net/projects/openmediavault/files/latest/download", "HEAD");
  return omvFromRedirect(r.location);
}

/** The newest installer for an app, or null when it can't be found right now (the person can still paste a link). */
export async function latestIso(kind: "truenas" | "omv"): Promise<LatestIso | null> {
  const hit = cache.get(kind);
  if (hit && Date.now() - hit.at < FRESH) return hit.iso;
  const iso = await lookup(kind).catch(() => null);
  // Remember a failure only briefly, so a short outage doesn't hide the download for hours.
  cache.set(kind, { at: iso ? Date.now() : Date.now() - FRESH + 5 * 60 * 1000, iso });
  return iso;
}
