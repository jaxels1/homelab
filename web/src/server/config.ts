import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Mode, Prefs, Status } from "@/lib/types";

export interface ProxmoxConn {
  host: string;
  tokenId: string;
  secret: string;
  insecureTLS: boolean;
}

export interface ShareDef {
  id: string;
  name: string;
  node: string;
  hostPath: string;
  pool?: string;
}

export interface StoredConfig {
  mode: Mode;
  onboarded: boolean;
  proxmox?: ProxmoxConn;
  prefs: Prefs;
  /** Launcher addresses by guest id (real hosts only; the demo keeps its own). */
  launchers: Record<string, string>;
  shares: ShareDef[];
}

const DEFAULTS: StoredConfig = {
  mode: "demo",
  onboarded: false,
  prefs: { layout: null, preset: "overview" },
  launchers: {},
  shares: [],
};

export const dataDir = () => process.env.STEROIDS_DATA_DIR || path.join(process.cwd(), ".data");
const file = () => path.join(dataDir(), "config.json");

/** Connection details from PVE_* environment variables. When set, they win and the UI can't change them. */
function envConn(): ProxmoxConn | null {
  // STEROIDS_IGNORE_PVE_ENV=1 lets a second copy run beside one that uses .env.local, for trying the setup flow.
  if (demoPinned() || process.env.STEROIDS_IGNORE_PVE_ENV === "1") return null;
  const host = process.env.PVE_HOST;
  const tokenId = process.env.PVE_TOKEN_ID;
  const secret = process.env.PVE_TOKEN_SECRET;
  if (!host || !tokenId || !secret) return null;
  const tls = (process.env.PVE_INSECURE_TLS ?? "true").toLowerCase();
  return { host, tokenId, secret, insecureTLS: tls === "1" || tls === "true" || tls === "yes" };
}

let cache: { at: number; cfg: StoredConfig } | null = null;

export async function loadConfig(): Promise<StoredConfig> {
  if (cache && Date.now() - cache.at < 1000) return cache.cfg;
  let cfg: StoredConfig = structuredClone(DEFAULTS);
  try {
    const raw = JSON.parse(await fs.readFile(file(), "utf8")) as Partial<StoredConfig>;
    cfg = { ...cfg, ...raw, prefs: { ...DEFAULTS.prefs, ...raw.prefs }, launchers: raw.launchers ?? {}, shares: raw.shares ?? [] };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.error("[steroids] config.json is unreadable, using defaults:", (e as Error).message);
  }
  const env = envConn();
  if (env) {
    cfg.proxmox = env;
    cfg.mode = "proxmox";
    cfg.onboarded = true;
  }
  if (demoPinned()) cfg.mode = "demo";
  cache = { at: Date.now(), cfg };
  return cfg;
}

export async function saveConfig(update: (cfg: StoredConfig) => void): Promise<StoredConfig> {
  const cfg = structuredClone(await loadConfig());
  update(cfg);
  const toWrite: StoredConfig = { ...cfg };
  // Never persist credentials that came from the environment.
  if (envConn()) delete toWrite.proxmox;
  await fs.mkdir(dataDir(), { recursive: true });
  const tmp = `${file()}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(toWrite, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file());
  cache = null;
  return loadConfig();
}

/** STEROIDS_MODE=demo pins the server to the demo lab and ignores any PVE_* variables. */
export function demoPinned() {
  return process.env.STEROIDS_MODE === "demo";
}

export function isEnvLocked() {
  return envConn() !== null || demoPinned();
}

/** `192.168.1.10` or `pve:8006` to `https://192.168.1.10:8006`, so the browser can link to the web interface. */
function hostOrigin(h: string): string {
  const s = /^https?:\/\//i.test(h) ? h : `https://${h}`;
  try {
    const u = new URL(s);
    if (!u.port && u.protocol === "https:") u.port = "8006";
    return `${u.protocol}//${u.host}`;
  } catch {
    return h;
  }
}

/** What the browser may know about the connection. Never includes the secret. */
export function publicStatus(cfg: StoredConfig): Status {
  return {
    mode: cfg.mode,
    onboarded: cfg.onboarded,
    host: cfg.proxmox?.host ? hostOrigin(cfg.proxmox.host) : undefined,
    tokenId: cfg.proxmox?.tokenId,
    hasSecret: !!cfg.proxmox?.secret,
    insecureTLS: cfg.proxmox?.insecureTLS ?? true,
    locked: isEnvLocked(),
  };
}
