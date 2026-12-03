import type {
  BackupsView,
  RemovedMachine,
  Nightly,
  ConsoleTicket,
  GuestAction,
  GuestRef,
  InstallOptions,
  InstallRequest,
  LogLine,
  NetworkView,
  Overview,
  Profile,
  RrdPoint,
  Share,
  StorageView,
  TaskDetail,
  UpdatesView,
  WifiNetwork,
} from "@/lib/types";

/** Everything the UI needs from a Proxmox cluster. The demo lab and a real host both implement it. */
export interface Adapter {
  readonly mode: "demo" | "proxmox";
  overview(): Promise<Overview>;
  history(node: string, timeframe: "hour" | "day"): Promise<RrdPoint[]>;
  guestAction(ref: GuestRef, action: GuestAction): Promise<{ task: string }>;
  setResources(ref: GuestRef, cores: number, memoryMB: number): Promise<{ needsRestart: boolean }>;
  setLauncher(ref: GuestRef, url: string | null): Promise<void>;
  /** Stop and delete an app the app store installed, with its disk. Shared folders are left alone. */
  uninstall(ref: GuestRef): Promise<void>;
  /** Saved copies of a machine, and where a new one can go. */
  backups(ref: GuestRef): Promise<BackupsView>;
  /** Save a copy of a machine now, while it keeps running. */
  backupNow(ref: GuestRef, storage: string): Promise<{ task: string }>;
  /** Add the machine to, or take it out of, the dashboard's nightly backup job. */
  setNightly(ref: GuestRef, on: boolean, storage: string): Promise<Nightly>;
  /** Put a machine back to one of its backups: stop it, replace it with the copy, and start it again if it was running. */
  restoreBackup(ref: GuestRef, volid: string): Promise<{ task: string }>;
  /** Machines that were removed but still have backups. */
  removedMachines(): Promise<RemovedMachine[]>;
  /** Make a removed machine again from one of its backups, with its old ID, and start it. */
  bringBack(volid: string): Promise<{ task: string; guest: string }>;
  guestLogs(ref: GuestRef): Promise<{ lines: LogLine[]; source: string }>;
  /** A one-time pass to show a machine's screen inside the dashboard (through the front door on the node). */
  consoleTicket(ref: GuestRef): Promise<ConsoleTicket>;
  storage(): Promise<StorageView>;
  createShare(name: string, pool: string, node: string): Promise<Share>;
  attachShare(shareId: string, ref: GuestRef, path: string): Promise<{ needsRestart: boolean }>;
  installOptions(appId: string): Promise<InstallOptions>;
  install(req: InstallRequest): Promise<{ task: string; guest: string }>;
  task(id: string, since: number): Promise<TaskDetail>;
  network(node?: string): Promise<NetworkView>;
  wifiScan(node: string): Promise<WifiNetwork[]>;
  wifiConnect(node: string, ssid: string, password: string): Promise<{ address: string }>;
  setProfile(profile: Profile): Promise<void>;
  /** Updates found by the last check (dashboard and app-store apps). */
  updates(): Promise<UpdatesView>;
  checkUpdates(): Promise<UpdatesView>;
  /** Install the chosen updates (ids from UpdatesView) one after another, as one task. */
  applyUpdates(ids: string[]): Promise<{ task: string }>;
}

export const guestId = (r: GuestRef) => `${r.node}/${r.type}/${r.vmid}`;

export function parseGuestId(id: string): GuestRef | null {
  const m = /^([A-Za-z0-9.-]+)\/(qemu|lxc)\/(\d+)$/.exec(id);
  return m ? { node: m[1], type: m[2] as GuestRef["type"], vmid: Number(m[3]) } : null;
}

/** Turn a friendly name into a valid Proxmox hostname. */
export function hostnameFrom(name: string): string {
  const h = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return h || "app";
}
