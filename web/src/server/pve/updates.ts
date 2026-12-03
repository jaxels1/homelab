import https from "node:https";
import type { UpdateItem, UpdatesView } from "@/lib/types";
import { CATALOG_BY_ID } from "@/lib/catalog";
import { callHelper } from "./helper";

/** Where releases of the dashboard are published. Matches RELEASES in deploy/helper.mjs. */
export const REPO = "jaxels1/homelab";
const EVERY = 6 * 60 * 60 * 1000;

interface State {
  items: UpdateItem[];
  checkedAt?: number;
  checking: boolean;
  timer?: NodeJS.Timeout;
}
const g = globalThis as unknown as { __steroidsUpdates?: State };
const state: State = (g.__steroidsUpdates ??= { items: [], checking: false });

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

function latestRelease(): Promise<string | null> {
  return new Promise((resolve) => {
    const req = https.get(
      `https://api.github.com/repos/${REPO}/releases/latest`,
      { headers: { "User-Agent": "home-dashboard", Accept: "application/vnd.github+json" }, timeout: 10000 },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => {
          try {
            resolve(res.statusCode === 200 ? (JSON.parse(body).tag_name as string) : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

export function view(): UpdatesView {
  return { items: state.items, checkedAt: state.checkedAt, checking: state.checking };
}
export const pendingCount = () => state.items.length;
export function drop(id: string) {
  state.items = state.items.filter((i) => i.id !== id);
}

/** Look for a newer dashboard release and newer app images. Only one check runs at a time. */
export async function check(node: string): Promise<UpdatesView> {
  if (state.checking) return view();
  state.checking = true;
  try {
    const items: UpdateItem[] = [];
    const latest = await latestRelease();
    const cur = currentVersion();
    if (latest && isNewer(latest, cur)) {
      items.push({ id: "dashboard", kind: "dashboard", name: "Dashboard", detail: cur === "dev" ? `Version ${latest}` : `${cur} to ${latest}` });
    }
    const { apps } = await callHelper<{ apps: { vmid: number; appId: string; hostname: string }[] }>({ op: "managed" }).catch(() => ({ apps: [] }));
    for (const a of apps) {
      const r = await callHelper<{ update: boolean }>({ op: "checkApp", vmid: a.vmid }, undefined, 11 * 60 * 1000).catch(() => null);
      if (r?.update) items.push({ id: `${node}/lxc/${a.vmid}`, kind: "app", name: a.hostname, detail: `New version of ${CATALOG_BY_ID[a.appId]?.name ?? a.appId}` });
    }
    state.items = items;
    state.checkedAt = Date.now();
  } finally {
    state.checking = false;
  }
  return view();
}

/** Check a minute after start, then every six hours. */
export function schedule(node: string) {
  if (state.timer) return;
  const run = () => check(node).catch(() => {});
  state.timer = setInterval(run, EVERY);
  state.timer.unref?.();
  setTimeout(run, 60 * 1000).unref?.();
}
