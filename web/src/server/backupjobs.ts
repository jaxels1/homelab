import type { Nightly } from "@/lib/types";

/** The one backup job the dashboard makes and owns. Jobs made in Proxmox are only ever read. */
export const NIGHTLY_ID = "homelab-nightly";
/** 2 AM: late enough that nobody is using the apps, early enough to finish before morning. */
export const NIGHTLY_AT = "02:00";
/** Copies kept per machine. A week of nights without filling a small disk. */
export const NIGHTLY_KEEP = 7;

/** A scheduled backup job as GET /cluster/backup returns it. */
export interface BackupJob {
  id: string;
  enabled?: number | boolean;
  all?: number | boolean;
  vmid?: string;
  exclude?: string;
  node?: string;
  schedule?: string;
  storage?: string;
  pool?: string;
}

export function vmidList(s: string | undefined): string[] {
  return (s ?? "")
    .split(/[,\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** Does this job back up the machine? Pool-based jobs can't be checked without more calls, so they count as no. */
export function covers(j: BackupJob, node: string, vmid: number): boolean {
  if (j.enabled === 0 || j.enabled === false) return false;
  if (j.node && j.node !== node) return false;
  if (j.all === 1 || j.all === true) return !vmidList(j.exclude).includes(String(vmid));
  return vmidList(j.vmid).includes(String(vmid));
}

/** What the machine's Backups section says about scheduled backups. A Proxmox job wins over ours. */
export function nightlyFor(jobs: BackupJob[], node: string, vmid: number): Nightly {
  const theirs = jobs.find((j) => j.id !== NIGHTLY_ID && covers(j, node, vmid));
  if (theirs) return { on: true, ours: false, schedule: theirs.schedule, storage: theirs.storage };
  const mine = jobs.find((j) => j.id === NIGHTLY_ID);
  if (mine && covers(mine, node, vmid)) return { on: true, ours: true, schedule: mine.schedule, storage: mine.storage, keep: NIGHTLY_KEEP };
  return { on: false, ours: false, storage: mine?.storage, keep: NIGHTLY_KEEP };
}

/** The machine list our job should have after switching one machine on or off. */
export function nextVmids(job: BackupJob | undefined, vmid: number, on: boolean): string[] {
  const now = vmidList(job?.vmid).filter((v) => v !== String(vmid));
  return on ? [...now, String(vmid)].sort((a, b) => Number(a) - Number(b)) : now;
}

/** Apps that no enabled backup job covers, by guest id. */
export function unprotected(guests: { id: string; node: string; vmid: number; template?: boolean; app?: unknown; status: string }[], jobs: BackupJob[]): string[] {
  // A job that backs up a Proxmox pool may cover any of them; rather say nothing than something wrong.
  if (jobs.some((j) => j.pool && j.enabled !== 0 && j.enabled !== false)) return [];
  return guests.filter((g) => g.app && !g.template && g.status !== "installing" && !jobs.some((j) => covers(j, g.node, g.vmid))).map((g) => g.id);
}
