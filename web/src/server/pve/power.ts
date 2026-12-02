import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Profile } from "@/lib/types";
import { dataDir } from "../config";

/**
 * Quiet / Performance on a real host: the Linux CPU governor, written straight to sysfs.
 * Only works when the dashboard runs on the Proxmox node itself (the installer gives its
 * service user write access to these files). Anywhere else `available()` is false and the switch stays hidden.
 */

const ROOT = process.env.STEROIDS_CPUFREQ_DIR || "/sys/devices/system/cpu/cpufreq";

const LOOPBACK = /^(https?:\/\/)?(127\.\d+\.\d+\.\d+|localhost|\[::1\])(:\d+)?\/?$/i;
/** The dashboard is talking to the machine it runs on. */
export const isLocalHost = (host: string) => LOOPBACK.test(host.trim());

async function policies(): Promise<string[]> {
  try {
    const names = await fs.readdir(ROOT);
    return names.filter((n) => /^policy\d+$/.test(n)).map((n) => path.join(ROOT, n));
  } catch {
    return [];
  }
}

const read = (f: string) => fs.readFile(f, "utf8").then((s) => s.trim(), () => "");

let cached: { at: number; ok: boolean } | null = null;

/** True when this process can change the governor. Checked at most once a minute. */
export async function available(): Promise<boolean> {
  if (cached && Date.now() - cached.at < 60_000) return cached.ok;
  let ok = false;
  const ps = await policies();
  if (ps.length) {
    const govs = (await read(path.join(ps[0], "scaling_available_governors"))).split(/\s+/);
    const writable = await fs.access(path.join(ps[0], "scaling_governor"), 2 /* W_OK */).then(() => true, () => false);
    ok = writable && govs.includes("performance") && govs.some((g) => g !== "performance");
  }
  cached = { at: Date.now(), ok };
  return ok;
}

/** Performance when every core runs the performance governor, Quiet otherwise. */
export async function current(): Promise<Profile> {
  const ps = await policies();
  if (!ps.length) return "quiet";
  const govs = await Promise.all(ps.map((p) => read(path.join(p, "scaling_governor"))));
  return govs.every((g) => g === "performance") ? "performance" : "quiet";
}

/** The governor Quiet uses: powersave on intel_pstate/amd-pstate, otherwise the gentlest dynamic one there is. */
export function quietGovernor(availableGovs: string[]): string | null {
  for (const g of ["powersave", "schedutil", "conservative", "ondemand"]) if (availableGovs.includes(g)) return g;
  return null;
}

export async function set(profile: Profile): Promise<void> {
  const ps = await policies();
  if (!ps.length) throw new Error("This machine doesn't expose CPU power settings.");
  for (const p of ps) {
    const govs = (await read(path.join(p, "scaling_available_governors"))).split(/\s+/);
    const gov = profile === "performance" ? "performance" : quietGovernor(govs);
    if (!gov) continue;
    await fs.writeFile(path.join(p, "scaling_governor"), gov);
    // Energy preference, where the driver has one. The performance governor pins it, so failures are fine.
    const epp = path.join(p, "energy_performance_preference");
    await fs.writeFile(epp, profile === "performance" ? "performance" : "balance_power").catch(() => {});
  }
  // Remembered so the service can put it back after a reboot (see deploy/power-restore.sh).
  await fs.writeFile(path.join(dataDir(), "power-mode"), profile).catch(() => {});
}
