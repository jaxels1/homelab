/** Types shared by the browser and the server. Sizes are bytes, times are unix seconds, rates are bytes/s. */

export type Mode = "demo" | "proxmox";
export type GuestType = "qemu" | "lxc";
export type GuestStatus = "running" | "stopped" | "paused" | "starting" | "stopping" | "installing" | "unknown";
export type GuestAction = "start" | "shutdown" | "stop" | "reboot";
export type Profile = "quiet" | "performance";

export interface Capabilities {
  /** Quiet / Performance switch (demo only: not in the Proxmox API). */
  powerProfile: boolean;
  /** Join Wi-Fi from the dashboard (demo only). */
  wifi: boolean;
  /** Proxmox VE 9.1+ can create containers from OCI images. */
  oci: boolean;
  /** Per-core clocks, temperatures and watts at the wall (demo only). */
  sensors: boolean;
  /** Link to the Proxmox web console for a guest. */
  console: boolean;
  /** A machine's screen opens inside the dashboard (installed on the node, behind its front door). */
  embeddedConsole?: boolean;
  /** Apps install with no pasted command (the root helper on the node, or the demo). Also enables chosen passwords. */
  oneClick?: boolean;
}

export interface NodeInfo {
  name: string;
  online: boolean;
  model?: string;
  cpuModel: string;
  cores: number;
  /** 0..1 */
  cpu: number;
  memUsed: number;
  memTotal: number;
  rootUsed: number;
  rootTotal: number;
  uptime: number;
  netIn: number;
  netOut: number;
  pveVersion: string;
  loadavg: [number, number, number];
  /** Demo sensors */
  coreClocks?: number[];
  tempC?: number;
  powerW?: number;
  fanRpm?: number;
}

export interface GuestApp {
  /** Catalog id, when Steroids installed it or recognised it. */
  id?: string;
  /** Where the launcher opens it. */
  url?: string;
  /** Logo address, for apps from the CasaOS store. */
  iconUrl?: string;
}

export interface Guest {
  /** `${node}/${type}/${vmid}` */
  id: string;
  vmid: number;
  node: string;
  type: GuestType;
  name: string;
  status: GuestStatus;
  /** 0..1 of its own cores */
  cpu: number;
  cores: number;
  mem: number;
  maxmem: number;
  disk: number;
  maxdisk: number;
  netIn: number;
  netOut: number;
  uptime: number;
  tags: string[];
  template: boolean;
  app?: GuestApp;
  ip?: string;
  /** 0..1 while installing */
  progress?: number;
  onboot?: boolean;
}

export interface GuestRef {
  node: string;
  type: GuestType;
  vmid: number;
}

export interface StoragePool {
  id: string;
  node: string;
  name: string;
  type: string;
  content: string[];
  used: number;
  total: number;
  active: boolean;
  shared: boolean;
  /** Backed by a disk that SMART says is failing. */
  atRisk?: boolean;
  /** Storage page only, for pools at risk: ids of the machines with a disk on it. */
  guests?: string[];
}

/** One saved copy of a machine, made by Proxmox's backup tool. */
export interface Backup {
  /** Proxmox volume id, like `local:backup/vzdump-lxc-104-2026_12_02-03_00_01.tar.zst` */
  volid: string;
  storage: string;
  /** Unix seconds */
  time: number;
  size: number;
  notes?: string;
  protected?: boolean;
}

/** A machine that no longer exists but still has backups, so it can be brought back. */
export interface RemovedMachine {
  vmid: number;
  node: string;
  type: "qemu" | "lxc";
  /** From the backups' notes; "Machine 120" when they have none. */
  name: string;
  /** Newest first. */
  backups: Backup[];
}

export interface BackupsView {
  backups: Backup[];
  /** Pools on the machine's node that can hold backups, most free space first. */
  targets: { id: string; name: string; free: number; atRisk?: boolean }[];
  /** Whether a scheduled backup job includes this machine. */
  nightly: Nightly;
}

export interface Nightly {
  on: boolean;
  /** True when the dashboard's own job covers it (so the dashboard can switch it off). */
  ours: boolean;
  /** Proxmox calendar text, like `02:00` or `sun 01:00`. */
  schedule?: string;
  storage?: string;
  /** How many copies the dashboard's job keeps per machine. */
  keep?: number;
}

export type DiskHealth = "ok" | "warning" | "failed" | "unknown";

export interface Disk {
  node: string;
  dev: string;
  model: string;
  serial?: string;
  size: number;
  kind: "ssd" | "hdd" | "nvme" | "usb" | "unknown";
  health: DiskHealth;
  /** Percent of rated life left (SSD/NVMe). */
  wearout?: number;
  tempC?: number;
  note?: string;
  usedBy?: string;
  /** Storage names on its node that sit on this disk, when Proxmox's layout shows it. */
  pools?: string[];
}

export interface ShareMount {
  guest: string;
  guestName: string;
  path: string;
}

export interface Share {
  id: string;
  name: string;
  node: string;
  hostPath: string;
  pool?: string;
  used?: number;
  mounts: ShareMount[];
  /** Command to run once in the host shell when the folder doesn't exist yet. */
  setup?: string;
}

export interface StorageView {
  pools: StoragePool[];
  disks: Disk[];
  shares: Share[];
}

export type TaskStatus = "running" | "ok" | "error";

export interface Task {
  id: string;
  node: string;
  type: string;
  /** Guest id or other target. */
  target?: string;
  title: string;
  user: string;
  start: number;
  end?: number;
  status: TaskStatus;
  exit?: string;
  /** 0..1 when known */
  progress?: number;
}

export interface LogLine {
  n: number;
  t: string;
}

export interface TaskDetail extends Task {
  lines: LogLine[];
  /** Line number to ask for next. */
  next: number;
  /** Set when the task created something the UI can open. */
  result?: { guest?: string; url?: string; finishCommand?: string; consoleUrl?: string };
}

export interface Overview {
  mode: Mode;
  cluster: string;
  nodes: NodeInfo[];
  guests: Guest[];
  pools: StoragePool[];
  disks: Disk[];
  tasks: Task[];
  updates: { node: string; count: number; pve?: string }[];
  capabilities: Capabilities;
  profile: Profile;
  /** Dashboard and app updates waiting to be installed (the Updates button shows only when this is above 0). */
  pendingUpdates?: number;
  /** Apps no backup job covers, by guest id. Missing when the jobs couldn't be read. */
  unprotected?: string[];
  /** Machines with a disk or a shared folder on storage whose disk is failing, by guest id. */
  atRisk?: string[];
  ts: number;
}

/** Something that can be updated from the dashboard: the dashboard itself, or an app the store installed. */
export interface UpdateItem {
  id: string;
  kind: "dashboard" | "app";
  name: string;
  detail: string;
  /** What changed, for a dashboard release. */
  notes?: string;
  url?: string;
}

/** Where the browser connects to see a machine's screen, and the one-time password for it. */
export interface ConsoleTicket {
  /** Path on the dashboard, such as /console-ws/pve/qemu/105?port=5900&vncticket=... */
  wsPath: string;
  password: string;
  /** The demo has no real screen; the page draws a stand-in. */
  demo?: boolean;
}

export interface UpdatesView {
  items: UpdateItem[];
  checkedAt?: number;
  checking: boolean;
  /** The dashboard version running now. */
  current?: string;
  /** Why updates can't be checked here, such as a copy running on a PC. */
  unavailable?: string;
}

export interface RrdPoint {
  t: number;
  /** 0..1 */
  cpu: number;
  memUsed: number;
  memTotal: number;
  netIn: number;
  netOut: number;
  powerW?: number;
}

export interface NetInterface {
  name: string;
  kind: "ethernet" | "bridge" | "bond" | "vlan" | "wireless" | "other";
  active: boolean;
  address?: string;
  gateway?: string;
  speed?: string;
  ports?: string;
  ssid?: string;
}

export interface NetworkView {
  node: string;
  interfaces: NetInterface[];
  /** True when the host can join Wi-Fi from the dashboard. */
  wifi: boolean;
}

export interface WifiNetwork {
  ssid: string;
  signal: number;
  band: string;
  secure: boolean;
  connected?: boolean;
}

export interface InstallOptions {
  nodes: { name: string; cores: number; memFree: number; memTotal: number }[];
  storages: { id: string; node: string; name: string; free: number; total: number; atRisk?: boolean }[];
  bridges: string[];
  nextId: number;
  oci: boolean;
  shares: Share[];
  /** Installer images already on the host, for virtual machine apps. */
  isos: { volid: string; name: string; node: string }[];
  /** The newest installer the dashboard can download for this app, when it knows where to look. */
  latestIso?: { name: string; url: string; version: string };
}

export interface InstallRequest {
  app: string;
  name: string;
  node: string;
  storage: string;
  cores: number;
  memoryMB: number;
  diskGB: number;
  webPort?: number;
  vmid?: number;
  bridge?: string;
  ip?: string;
  gateway?: string;
  onboot?: boolean;
  share?: { id: string; path: string };
  /** A first password for apps that take one. Passed to the app once and never stored. */
  password?: string;
  /** Virtual machine apps: an ISO already on the host (volid) or a link to download one. */
  iso?: string;
  isoUrl?: string;
  /** A second disk for files, for NAS virtual machines. */
  dataDiskGB?: number;
}

export interface ConnectionInput {
  host: string;
  tokenId: string;
  secret?: string;
  insecureTLS: boolean;
}

export interface Status {
  mode: Mode;
  onboarded: boolean;
  host?: string;
  tokenId?: string;
  hasSecret: boolean;
  insecureTLS: boolean;
  /** Set by environment variables, so the UI can't change it. */
  locked: boolean;
}

export interface TestResult {
  ok: boolean;
  version?: string;
  nodes?: string[];
  /** Plain-language reason and fix when it failed. */
  error?: string;
  hint?: string;
}

export type WidgetSize = "s" | "m" | "l";
export interface WidgetItem {
  id: string;
  type: string;
  size: WidgetSize;
}

export interface Prefs {
  layout: WidgetItem[] | null;
  preset: string;
  appearance?: import("./theme").Appearance;
}
