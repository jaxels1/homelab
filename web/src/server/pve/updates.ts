import https from "node:https";
import type { UpdateItem, UpdatesView } from "@/lib/types";
import { CATALOG_BY_ID } from "@/lib/catalog";
import { cachedStoreApp } from "../store/casaos";
import { callHelper } from "./helper";

/** Where releases of the dashboard are published. Matches RELEASES in deploy/helper.mjs. */
export const REPO = "jaxels1/homelab";
/** A new dashboard release is one small request away, and an unchanged answer (304) doesn't count against GitHub's limit. */
const DASH_EVERY = 15 * 60 * 1000;
/** Someone has the dashboard open and the last release check is older than this: look again in the background. */
const DASH_STALE = 5 * 60 * 1000;
/** Checking apps pulls their images, so it runs far less often. */
const APPS_EVERY = 6 * 60 * 60 * 1000;

interface Release {
  tag: string;
  notes?: string;
  url?: string;
}

interface State {
  /** The dashboard's own update, from the release check. */
  dash: UpdateItem | null;
  /** App updates, from the slower image check. */
  apps: UpdateItem[];
  checkedAt?: number;
  appsCheckedAt?: number;
  /** When the release check last ran, answered or not, so a dead network isn't asked every few seconds. */
  dashTriedAt?: number;
  etag?: string;
  release?: Release;
  checking: boolean;
  dashChecking?: Promise<void>;
  timer?: NodeJS.Timeout;
}
const g = globalThis as unknown as { __steroidsUpdates2?: State };
const state: State = (g.__steroidsUpdates2 ??= { dash: null, apps: [], checking: false });

export function currentVersion(): string {
  return process.env.STEROIDS_VERSION || "dev";
}

/** v1.2.3 -> [1,2,3]; anything else (such as "dev") sorts below every release. */
function parse(v: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
export function isNewer(latest: string, current: string): boolean {
  const a = parse(latest);
  if (!a) return false;
  const b = parse(current);
  if (!b) return true;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** Release notes without the install instructions every release repeats. */
export function cleanNotes(body: unknown): string | undefined {
  if (typeof body !== "string") return undefined;
  const text = body
    .replace(/Install from the Proxmox shell:[\s\S]*?```[\s\S]*?```/i, "")
    .replace(/\r/g, "")
    .trim();
  return text ? text.slice(0, 4000) : undefined;
}

/** The latest release, "same" when it hasn't changed since the last ask, or null when GitHub can't be reached. */
function latestRelease(): Promise<Release | "same" | null> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = { "User-Agent": "home-dashboard", Accept: "application/vnd.github+json" };
    if (state.etag && state.release) headers["If-None-Match"] = state.etag;
    const req = https.get(`https://api.github.com/repos/${REPO}/releases/latest`, { headers, timeout: 10000 }, (res) => {
      if (res.statusCode === 304) {
        res.resume();
        return resolve("same");
      }
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          if (res.statusCode !== 200) return resolve(null);
          const j = JSON.parse(body) as { tag_name?: unknown; body?: unknown; html_url?: unknown };
          if (typeof j.tag_name !== "string") return resolve(null);
          const etag = res.headers.etag;
          if (typeof etag === "string") state.etag = etag;
          resolve({ tag: j.tag_name, notes: cleanNotes(j.body), url: typeof j.html_url === "string" ? j.html_url : undefined });
        } catch {
          resolve(null);
        }
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

const items = () => (state.dash ? [...state.apps, state.dash] : state.apps);
export function view(): UpdatesView {
  return { items: items(), checkedAt: state.checkedAt, checking: state.checking, current: currentVersion() };
}
export const pendingCount = () => items().length;
export function drop(id: string) {
  if (id === "dashboard") state.dash = null;
  state.apps = state.apps.filter((i) => i.id !== id);
}

/** Ask GitHub for the newest dashboard release. A failed lookup keeps what we knew. Calls at the same time share one request. */
function checkDashboard(): Promise<void> {
  state.dashChecking ??= (async () => {
    state.dashTriedAt = Date.now();
    const r = await latestRelease();
    if (r === null) return;
    if (r !== "same") state.release = r;
    const rel = state.release!;
    const cur = currentVersion();
    state.dash = isNewer(rel.tag, cur)
      ? { id: "dashboard", kind: "dashboard", name: "Dashboard", detail: cur === "dev" ? `Version ${rel.tag}` : `${cur} to ${rel.tag}`, notes: rel.notes, url: rel.url }
      : null;
    state.checkedAt = Date.now();
  })().finally(() => (state.dashChecking = undefined));
  return state.dashChecking;
}

/** Look for a newer dashboard release and newer app images. Only one check runs at a time. */
export async function check(node: string): Promise<UpdatesView> {
  if (state.checking) return view();
  state.checking = true;
  try {
    await checkDashboard();
    const apps: UpdateItem[] = [];
    const { apps: managed } = await callHelper<{ apps: { vmid: number; appId: string; hostname: string }[] }>({ op: "managed" }).catch(() => ({ apps: [] }));
    for (const a of managed) {
      const r = await callHelper<{ update: boolean }>({ op: "checkApp", vmid: a.vmid }, undefined, 11 * 60 * 1000).catch(() => null);
      if (r?.update) apps.push({ id: `${node}/lxc/${a.vmid}`, kind: "app", name: a.hostname, detail: `New version of ${CATALOG_BY_ID[a.appId]?.name ?? cachedStoreApp(a.appId)?.name ?? a.hostname}` });
    }
    state.apps = apps;
    state.checkedAt = state.appsCheckedAt = Date.now();
  } finally {
    state.checking = false;
  }
  return view();
}

/**
 * Called whenever someone loads the dashboard. Starts the timers once: everything a minute after start,
 * then a release check every 15 minutes and an app check every six hours. While the dashboard is open,
 * a release check older than five minutes is redone in the background, so a new release shows up soon
 * after it is published even if the timers were asleep.
 */
export function schedule(node: string) {
  if (!state.timer) {
    state.timer = setInterval(() => {
      if (state.checking) return;
      const appsDue = Date.now() - (state.appsCheckedAt ?? 0) >= APPS_EVERY;
      (appsDue ? check(node) : checkDashboard()).catch(() => {});
    }, DASH_EVERY);
    state.timer.unref?.();
    setTimeout(() => check(node).catch(() => {}), 60 * 1000).unref?.();
    // Know about the dashboard's own updates right away; apps can wait the minute.
    checkDashboard().catch(() => {});
    return;
  }
  if (!state.checking && Date.now() - (state.dashTriedAt ?? 0) > DASH_STALE) checkDashboard().catch(() => {});
}
