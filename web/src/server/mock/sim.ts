/**
 * The demo lab: a two-node homelab that behaves like a real one.
 * Time moves forward on every read (no timers), so nothing runs while nobody is looking
 * and tests can drive it with a fake clock.
 */
import type {
  Backup,
  BackupsView,
  RemovedMachine,
  Nightly,
  ConsoleTicket,
  Disk,
  Guest,
  GuestAction,
  GuestRef,
  GuestStatus,
  InstallOptions,
  InstallRequest,
  LogLine,
  NetworkView,
  NodeInfo,
  Overview,
  Profile,
  RrdPoint,
  Share,
  StoragePool,
  StorageView,
  Task,
  TaskDetail,
  WifiNetwork,
  UpdatesView,
  UpdateItem,
} from "@/lib/types";
import { CATALOG_BY_ID, appUrl, type CatalogApp } from "@/lib/catalog";
import { findStoreApp } from "../store/casaos";
import { taskTitle } from "@/lib/tasks";
import { badRequest, conflict, notFound } from "../errors";
import { guestId, type Adapter } from "../adapter";
import { NIGHTLY_AT, NIGHTLY_ID, nextVmids, nightlyFor, unprotected, type BackupJob } from "../backupjobs";

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
const TiB = 1024 ** 4;

/** Repeatable noise in 0..1 for a given seed and step. */
function hash(seed: number, i: number): number {
  const x = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return x - Math.floor(x);
}
/** Smooth noise in 0..1: cosine blend between hashed steps. */
function smooth(seed: number, t: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = (1 - Math.cos(f * Math.PI)) / 2;
  return hash(seed, i) * (1 - u) + hash(seed, i + 1) * u;
}

interface Load {
  cpu: number;
  cpuVar: number;
  mem: number;
  net: number;
}

interface SimGuest extends Guest {
  load: Load;
  seed: number;
  createdAt: number;
}

interface SimNode extends NodeInfo {
  seed: number;
  baseMem: number;
}

interface Step {
  at: number;
  line: string;
  progress?: number;
}

interface SimTask {
  task: Task;
  steps: Step[];
  startMs: number;
  durationMs: number;
  fail?: string;
  done: boolean;
  onDone?: () => void;
  onStep?: (progress: number) => void;
  result?: TaskDetail["result"];
}

const WIFI: WifiNetwork[] = [
  { ssid: "Mesh-Home 5G", signal: -48, band: "5 GHz", secure: true },
  { ssid: "Mesh-Home", signal: -55, band: "2.4 GHz", secure: true },
  { ssid: "Lab-IoT", signal: -63, band: "2.4 GHz", secure: true },
  { ssid: "DIRECT-tv-417", signal: -71, band: "5 GHz", secure: true },
  { ssid: "Neighbors Guest", signal: -82, band: "2.4 GHz", secure: false },
];

const APP_LOGS: Record<string, string[]> = {
  jellyfin: [
    "[INF] Jellyfin version: 10.11.2",
    "[INF] Loading media library: Films (412 items), Series (38 shows)",
    "[INF] Scheduled task 'Scan Media Library' completed after 0 minute(s) and 41 seconds",
    "[INF] Playback start: Sam on Living room TV, direct play",
    "[INF] Playback stop: Sam on Living room TV, 1h 52m",
    "[INF] Startup complete 0:00:03.2",
  ],
  pihole: [
    "query[A] api.weather.com from 192.168.1.62",
    "gravity blocked ads.doubleclick.net is 0.0.0.0",
    "query[AAAA] time.apple.com from 192.168.1.71",
    "forwarded time.apple.com to 1.1.1.1",
    "gravity blocked telemetry.tv-vendor.example is 0.0.0.0",
    "Blocking status: enabled, 18.4% of 41,203 queries today",
  ],
  "home-assistant": [
    "INFO (MainThread) [homeassistant.components.automation] Turned on Hallway lights at sunset",
    "INFO (MainThread) [homeassistant.setup] Setting up zha",
    "WARNING (MainThread) [homeassistant.components.sensor] Kitchen temperature sensor has not reported for 15 minutes",
    "INFO (MainThread) [homeassistant.core] Starting Home Assistant 2026.11.3",
  ],
  immich: [
    "immich_server  | [Nest] LOG [MediaService] Generated thumbnails for 128 assets",
    "immich_machine_learning | Loaded face detection model buffalo_l",
    "immich_server  | [Nest] LOG [JobService] Backup from iPhone of Alex: 46 new photos",
    "immich_server  | [Nest] LOG [Api:EventRepository] Websocket connect from 192.168.1.71",
  ],
  "uptime-kuma": [
    "[MONITOR] INFO: Monitor #4 'Nextcloud': Successful response 212 ms",
    "[MONITOR] WARN: Monitor #7 'nas-backup SMB': Failing: connect ECONNREFUSED 192.168.1.44:445",
    "[MONITOR] INFO: Monitor #2 'Jellyfin': Successful response 38 ms",
  ],
  nextcloud: [
    "Apache/2.4.62 configured -- resuming normal operations",
    "cron.php: finished background jobs in 4.1 s",
    "files_versions: expired 214 old versions for user sam",
  ],
  crafty: [
    "[Crafty] INFO: Crafty Controller 4.6.1 started on https://0.0.0.0:8443",
    "[Crafty] INFO: Server 'Survival' started, Java 21, 4096 MB",
    "[Survival] Done (6.112s)! For help, type \"help\"",
    "[Survival] Mira joined the game",
    "[Crafty] INFO: Backup of 'Survival' finished, 412 MB",
  ],
  vaultwarden: [
    "[INFO] Rocket has launched from http://0.0.0.0:80",
    "[vaultwarden::api::identity][INFO] User sam@home.lan logged in successfully. IP: 192.168.1.71",
    "[vaultwarden::api::core][INFO] Sync for user sam@home.lan",
  ],
};

const GENERIC_LOGS = [
  "systemd[1]: Started Daily apt download activities.",
  "systemd[1]: Reached target multi-user.target.",
  "sshd[214]: Server listening on 0.0.0.0 port 22.",
  "cron[188]: (root) CMD (run-parts /etc/cron.hourly)",
];

export class DemoLab implements Adapter {
  readonly mode = "demo" as const;
  private now: () => number;
  private last: number;
  private profile: Profile = "quiet";
  private profileLog: { t: number; profile: Profile }[] = [];
  private nodes: SimNode[];
  private guests = new Map<string, SimGuest>();
  private tasks: SimTask[] = [];
  private pools: StoragePool[];
  private disks: Disk[];
  private shares: Share[];
  private wifi: { ssid: string; address: string } | null = null;
  private pid = 0x4a10;
  /** Saved copies by guest id, filled with a few nightly ones the first time a machine is asked about. */
  private backupsBy = new Map<string, Backup[]>();
  /** Machines that were uninstalled while they had backups, as they were, so Bring back can make them again. */
  private removed = new Map<string, SimGuest>();
  /** Scheduled backup jobs: one made "in Proxmox" for every machine on pve-home, and the dashboard's own once it's used. */
  private jobs: BackupJob[] = [{ id: "backup-6f1c2a", all: 1, node: "pve-home", schedule: "03:00", storage: "local", enabled: 1 }];

  constructor(now: () => number = Date.now) {
    this.now = now;
    this.last = now();
    const t = Math.floor(this.last / 1000);

    this.nodes = [
      {
        name: "pve-home",
        online: true,
        model: "HP ProDesk 600 G4 Mini",
        cpuModel: "Intel Core i5-8500T",
        cores: 6,
        cpu: 0.2,
        memUsed: 24.5 * GiB,
        memTotal: 32 * GiB,
        rootUsed: 18.2 * GiB,
        rootTotal: 94 * GiB,
        uptime: 41 * 86400 + 3 * 3600 + 1200,
        netIn: 0,
        netOut: 0,
        pveVersion: "9.1.2",
        loadavg: [0.82, 0.74, 0.69],
        seed: 1,
        baseMem: 8.6 * GiB,
      },
      {
        name: "pve-attic",
        online: true,
        model: "Lenovo ThinkCentre M720q Tiny",
        cpuModel: "Intel Core i3-8100T",
        cores: 4,
        cpu: 0.15,
        memUsed: 9 * GiB,
        memTotal: 16 * GiB,
        rootUsed: 9.4 * GiB,
        rootTotal: 48 * GiB,
        uptime: 12 * 86400 + 7 * 3600,
        netIn: 0,
        netOut: 0,
        pveVersion: "9.1.2",
        loadavg: [0.4, 0.38, 0.35],
        seed: 2,
        baseMem: 1.8 * GiB,
      },
    ];

    const g = (
      node: string,
      type: "qemu" | "lxc",
      vmid: number,
      name: string,
      status: GuestStatus,
      cores: number,
      memGiB: number,
      diskGiB: number,
      load: Load,
      app?: string,
      ip?: string,
      tags: string[] = [],
    ) => {
      const cat = app ? CATALOG_BY_ID[app] : undefined;
      const guest: SimGuest = {
        id: guestId({ node, type, vmid }),
        vmid,
        node,
        type,
        name,
        status,
        cpu: status === "running" ? load.cpu : 0,
        cores,
        mem: status === "running" ? load.mem * memGiB * GiB : 0,
        maxmem: memGiB * GiB,
        disk: diskGiB * GiB * 0.42,
        maxdisk: diskGiB * GiB,
        netIn: 0,
        netOut: 0,
        uptime: status === "running" ? 41 * 86400 - vmid * 977 : 0,
        tags: cat ? ["steroids", `app-${cat.id}`, ...tags] : tags,
        template: false,
        app: cat ? { id: cat.id, url: appUrl(cat, ip) } : undefined,
        ip,
        onboot: status === "running",
        load,
        seed: vmid,
        createdAt: t - 90 * 86400,
      };
      this.guests.set(guest.id, guest);
    };

    g("pve-home", "qemu", 100, "Home Assistant", "running", 2, 4, 32, { cpu: 0.06, cpuVar: 0.05, mem: 0.78, net: 40e3 }, "home-assistant", "192.168.1.45");
    g("pve-home", "lxc", 101, "Pi-hole", "running", 1, 0.5, 4, { cpu: 0.03, cpuVar: 0.03, mem: 0.38, net: 12e3 }, "pihole", "192.168.1.53");
    g("pve-home", "qemu", 102, "Nextcloud", "running", 2, 4, 64, { cpu: 0.05, cpuVar: 0.08, mem: 0.6, net: 90e3 }, "nextcloud", "192.168.1.46");
    g("pve-home", "lxc", 103, "Uptime Kuma", "running", 1, 0.5, 4, { cpu: 0.04, cpuVar: 0.02, mem: 0.31, net: 6e3 }, "uptime-kuma", "192.168.1.47");
    g("pve-home", "lxc", 104, "Jellyfin", "running", 4, 4, 16, { cpu: 0.04, cpuVar: 0.22, mem: 0.45, net: 1.6e6 }, "jellyfin", "192.168.1.48", ["media"]);
    g("pve-home", "lxc", 105, "Immich", "running", 4, 6, 32, { cpu: 0.07, cpuVar: 0.18, mem: 0.85, net: 220e3 }, "immich", "192.168.1.49", ["media"]);
    g("pve-home", "qemu", 110, "nas-backup", "stopped", 2, 2, 32, { cpu: 0.02, cpuVar: 0.02, mem: 0.5, net: 5e3 }, undefined, "192.168.1.44", ["backup"]);
    g("pve-attic", "lxc", 106, "Crafty Controller", "running", 4, 6, 24, { cpu: 0.12, cpuVar: 0.2, mem: 0.7, net: 120e3 }, "crafty", "192.168.1.50", ["games"]);
    g("pve-attic", "lxc", 107, "Vaultwarden", "running", 1, 0.5, 4, { cpu: 0.01, cpuVar: 0.01, mem: 0.22, net: 3e3 }, "vaultwarden", "192.168.1.51");
    g("pve-attic", "qemu", 111, "win11-lab", "stopped", 4, 8, 64, { cpu: 0.1, cpuVar: 0.1, mem: 0.8, net: 30e3 }, undefined, undefined, ["lab"]);

    // An app uninstalled two weeks ago, whose backups are still on local: what Bring back is for.
    g("pve-home", "lxc", 120, "Paperless-ngx", "running", 2, 2, 16, { cpu: 0.03, cpuVar: 0.04, mem: 0.5, net: 8e3 }, "paperless", "192.168.1.54");
    {
      const gone = this.guests.get("pve-home/lxc/120")!;
      this.guests.delete(gone.id);
      this.removed.set(gone.id, gone);
      const day = Math.floor(t / 86400) * 86400 - 5 * 3600;
      this.backupsBy.set(gone.id, [
        { volid: "local:backup/vzdump-lxc-120-night-1.tar.zst", storage: "local", time: day - 15 * 86400, size: 1.4 * GiB, notes: "Paperless-ngx, nightly" },
        { volid: "local:backup/vzdump-lxc-120-night-2.tar.zst", storage: "local", time: day - 16 * 86400, size: 1.38 * GiB, notes: "Paperless-ngx, nightly" },
      ]);
    }

    this.pools = [
      { id: "pve-home/local", node: "pve-home", name: "local", type: "dir", content: ["iso", "vztmpl", "backup"], used: 18.2 * GiB, total: 94 * GiB, active: true, shared: false },
      { id: "pve-home/local-lvm", node: "pve-home", name: "local-lvm", type: "lvmthin", content: ["images", "rootdir"], used: 131 * GiB, total: 348 * GiB, active: true, shared: false },
      { id: "pve-home/tank", node: "pve-home", name: "tank", type: "zfspool", content: ["images", "rootdir"], used: 1.92 * TiB, total: 3.6 * TiB, active: true, shared: false, atRisk: true },
      { id: "pve-attic/local", node: "pve-attic", name: "local", type: "dir", content: ["iso", "vztmpl", "backup"], used: 9.4 * GiB, total: 48 * GiB, active: true, shared: false },
      { id: "pve-attic/local-lvm", node: "pve-attic", name: "local-lvm", type: "lvmthin", content: ["images", "rootdir"], used: 96 * GiB, total: 410 * GiB, active: true, shared: false },
    ];

    this.disks = [
      { node: "pve-home", dev: "/dev/sda", model: "Samsung SSD 870 EVO 500GB", serial: "S62BNJ0R418720", size: 500 * 1e9, kind: "ssd", health: "ok", wearout: 98, tempC: 34, usedBy: "Proxmox VE and local-lvm", pools: ["local", "local-lvm"] },
      {
        node: "pve-home",
        dev: "/dev/sdb",
        model: "WDC WD40EFZX-68AWUN0",
        serial: "WD-WX92D61FA7Y1",
        size: 4 * 1e12,
        kind: "hdd",
        health: "warning",
        tempC: 39,
        usedBy: "ZFS pool tank",
        pools: ["tank"],
        note: "It has started to wear out: 8 bad spots so far and 2 more failing. Copy anything important off it and plan a replacement.",
      },
      { node: "pve-attic", dev: "/dev/nvme0n1", model: "WD_BLACK SN770 500GB", serial: "23071A801234", size: 500 * 1e9, kind: "nvme", health: "ok", wearout: 96, tempC: 41, usedBy: "Proxmox VE and local-lvm", pools: ["local", "local-lvm"] },
    ];

    this.shares = [
      { id: "media", name: "media", node: "pve-home", hostPath: "/tank/media", pool: "tank", used: 1.41 * TiB, mounts: [{ guest: "pve-home/lxc/104", guestName: "Jellyfin", path: "/media" }] },
      { id: "photos", name: "photos", node: "pve-home", hostPath: "/tank/photos", pool: "tank", used: 286 * GiB, mounts: [{ guest: "pve-home/lxc/105", guestName: "Immich", path: "/opt/immich/library" }] },
      { id: "backups", name: "backups", node: "pve-home", hostPath: "/tank/backups", pool: "tank", used: 212 * GiB, mounts: [] },
    ];

    this.seedTasks(t);
    this.tick();
  }

  // ---------------------------------------------------------------- time

  private nowSec() {
    return Math.floor(this.now() / 1000);
  }

  private nextUpid(node: string, type: string, id: string, start: number) {
    this.pid += 7;
    const hex = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, "0");
    return `UPID:${node}:${hex(this.pid, 8)}:${hex(this.pid * 31, 8)}:${hex(start, 8)}:${type}:${id}:root@pam!steroids:`;
  }

  private seedTasks(t: number) {
    const day = 86400;
    const midnight = t - (t % day);
    const push = (task: Omit<Task, "id">) => {
      const id = this.nextUpid(task.node, task.type, task.target?.split("/")[2] ?? "", task.start);
      this.tasks.push({ task: { ...task, id }, steps: [], startMs: task.start * 1000, durationMs: 0, done: true });
    };
    for (let d = 34; d >= 0; d--) {
      const start = midnight - d * day + 2 * 3600;
      if (start > t) continue;
      if (d === 17) continue; // skipped: the host was rebooting for a kernel update
      const failed = d <= 2;
      push({
        node: "pve-home",
        type: "vzdump",
        title: "Scheduled backup",
        user: "root@pam",
        start,
        end: start + (failed ? 1260 : 1840),
        status: failed ? "error" : "ok",
        exit: failed ? "job errors: nas-backup: unable to write to tank: I/O error on sdb" : "OK",
      });
    }
    push({ node: "pve-home", type: "qmsnapshot", target: "pve-home/qemu/100", title: "Snapshot Home Assistant", user: "root@pam", start: t - 3 * 3600, end: t - 3 * 3600 + 34, status: "ok", exit: "OK" });
    push({ node: "pve-home", type: "aptupdate", title: "Check for updates", user: "root@pam", start: t - 20 * 3600, end: t - 20 * 3600 + 18, status: "ok", exit: "OK" });
    push({ node: "pve-attic", type: "vzstart", target: "pve-attic/lxc/106", title: "Start Crafty Controller", user: "root@pam", start: t - 2 * day, end: t - 2 * day + 4, status: "ok", exit: "OK" });
    push({ node: "pve-home", type: "vzreboot", target: "pve-home/lxc/101", title: "Restart Pi-hole", user: "root@pam", start: t - 26 * 3600, end: t - 26 * 3600 + 6, status: "ok", exit: "OK" });
  }

  /** Move the simulation forward to now. */
  private tick() {
    const nowMs = this.now();
    const dt = Math.min(30, Math.max(0, (nowMs - this.last) / 1000));
    this.last = nowMs;
    const ts = nowMs / 1000;
    const perf = this.profile === "performance";

    for (const g of this.guests.values()) {
      if (g.status === "running") {
        const n = smooth(g.seed, ts / 9);
        const spike = hash(g.seed, Math.floor(ts / 2)) > 0.93 ? 0.25 : 0;
        g.cpu = Math.min(1, Math.max(0.002, g.load.cpu + g.load.cpuVar * n + spike * g.load.cpuVar));
        g.mem = Math.min(g.maxmem, g.maxmem * (g.load.mem + 0.04 * (smooth(g.seed + 50, ts / 40) - 0.5)));
        const nn = smooth(g.seed + 99, ts / 5);
        g.netIn = g.load.net * (0.4 + 1.2 * nn);
        g.netOut = g.load.net * 0.25 * (0.4 + 1.2 * (1 - nn));
        g.uptime += dt;
      } else if (g.status === "stopped") {
        g.cpu = 0;
        g.mem = 0;
        g.netIn = 0;
        g.netOut = 0;
        g.uptime = 0;
      }
    }

    for (const node of this.nodes) {
      const mine = [...this.guests.values()].filter((g) => g.node === node.name);
      const busy = mine.reduce((s, g) => s + g.cpu * g.cores, 0);
      node.cpu = Math.min(1, 0.015 + busy / node.cores);
      const vmMem = mine.filter((g) => g.type === "qemu" && g.status === "running").reduce((s, g) => s + g.maxmem, 0);
      const ctMem = mine.filter((g) => g.type === "lxc" && g.status !== "stopped").reduce((s, g) => s + g.mem, 0);
      node.memUsed = Math.min(node.memTotal * 0.97, node.baseMem + vmMem + ctMem);
      node.netIn = mine.reduce((s, g) => s + g.netIn, 0) + 4e3;
      node.netOut = mine.reduce((s, g) => s + g.netOut, 0) + 2e3;
      node.uptime += dt;
      const l = node.cpu * node.cores;
      node.loadavg = [
        +(node.loadavg[0] + (l - node.loadavg[0]) * Math.min(1, dt / 60)).toFixed(2),
        +(node.loadavg[1] + (l - node.loadavg[1]) * Math.min(1, dt / 300)).toFixed(2),
        +(node.loadavg[2] + (l - node.loadavg[2]) * Math.min(1, dt / 900)).toFixed(2),
      ];
      const lo = perf ? 3.6 : 0.8;
      const hi = perf ? 4.1 : 1.5;
      node.coreClocks = Array.from({ length: node.cores }, (_, i) => +(lo + (hi - lo) * smooth(node.seed * 10 + i, ts / 3)).toFixed(2));
      node.powerW = +((perf ? 22 : 8.5) + node.cpu * (perf ? 26 : 18) + (node.name === "pve-attic" ? -2 : 0)).toFixed(1);
      node.tempC = Math.round((perf ? 58 : 44) + node.cpu * 22);
      node.fanRpm = perf ? 2900 : node.cpu > 0.5 ? 2300 : 1850;
    }

    for (const st of this.tasks) {
      if (st.done) continue;
      const el = nowMs - st.startMs;
      const reached = st.steps.filter((s) => s.at <= el);
      const p = reached.reduce((m, s) => (s.progress != null ? s.progress : m), st.task.progress ?? 0);
      st.task.progress = p;
      st.onStep?.(p);
      if (el >= st.durationMs) {
        st.done = true;
        st.task.end = Math.floor((st.startMs + st.durationMs) / 1000);
        st.task.status = st.fail ? "error" : "ok";
        st.task.exit = st.fail ?? "OK";
        st.task.progress = 1;
        if (!st.fail) st.onDone?.();
      }
    }
  }

  private guest(ref: GuestRef | string): SimGuest {
    const id = typeof ref === "string" ? ref : guestId(ref);
    const g = this.guests.get(id);
    if (!g) throw notFound("That app or machine no longer exists. It may have been removed.");
    return g;
  }

  private node(name: string): SimNode {
    const n = this.nodes.find((x) => x.name === name);
    if (!n) throw notFound(`There's no machine called ${name} in this cluster.`);
    return n;
  }

  // A newer dashboard and a newer Jellyfin image, so the Updates button has something to show.
  private updateItems: UpdateItem[] = [
    { id: "dashboard", kind: "dashboard", name: "Dashboard", detail: "v0.6.1 to v0.6.2", notes: "- Bring back a removed app from its backups\n- Restore a machine from its backups\n- New apps never reuse the ID of a removed one" },
    { id: "pve-home/lxc/104", kind: "app", name: "Jellyfin", detail: "New version of Jellyfin" },
  ];
  private updatesCheckedAt = Date.now();

  async updates(): Promise<UpdatesView> {
    return { items: this.updateItems, checkedAt: this.updatesCheckedAt, checking: false, current: "v0.6.1" };
  }

  async checkUpdates(): Promise<UpdatesView> {
    this.updatesCheckedAt = Date.now();
    return this.updates();
  }

  async applyUpdates(ids: string[]): Promise<{ task: string }> {
    this.tick();
    const picked = this.updateItems.filter((i) => ids.includes(i.id));
    if (!picked.length) throw badRequest("Pick at least one thing to update.");
    const steps: [number, string, number?][] = [];
    picked.forEach((p, i) => {
      const base = i * 4000;
      steps.push([base + 300, `${p.name}: ${p.detail}`, (i + 0.1) / picked.length]);
      steps.push([base + 2500, p.kind === "app" ? "  Pulling the new image" : "  Downloading the new version", (i + 0.6) / picked.length]);
      steps.push([base + 3800, "  Updated.", (i + 1) / picked.length]);
    });
    const st = this.startTask({
      node: "pve-home",
      type: "update",
      title: picked.length === 1 ? `Update ${picked[0].name}` : `Update ${picked.length} items`,
      steps,
      onDone: () => {
        this.updateItems = this.updateItems.filter((i) => !ids.includes(i.id));
      },
    });
    return { task: st.task.id };
  }

  private startTask(opts: {
    node: string;
    type: string;
    target?: string;
    title: string;
    steps: [number, string, number?][];
    fail?: string;
    onDone?: () => void;
    onStep?: (p: number) => void;
    result?: TaskDetail["result"];
  }): SimTask {
    const start = this.nowSec();
    const id = this.nextUpid(opts.node, opts.type, opts.target?.split("/")[2] ?? "", start);
    const steps = opts.steps.map(([at, line, progress]) => ({ at, line, progress }));
    const st: SimTask = {
      task: { id, node: opts.node, type: opts.type, target: opts.target, title: opts.title, user: "root@pam!steroids", start, status: "running", progress: 0 },
      steps,
      startMs: this.now(),
      durationMs: steps.length ? steps[steps.length - 1].at : 0,
      fail: opts.fail,
      done: false,
      onDone: opts.onDone,
      onStep: opts.onStep,
      result: opts.result,
    };
    this.tasks.push(st);
    return st;
  }

  // ---------------------------------------------------------------- reads

  async overview(): Promise<Overview> {
    this.tick();
    const guests: Guest[] = [...this.guests.values()]
      .sort((a, b) => a.vmid - b.vmid)
      .map((g) => {
        const { load: _l, seed: _s, createdAt: _c, ...rest } = g;
        void _l;
        void _s;
        void _c;
        return { ...rest };
      });
    const nodes: NodeInfo[] = this.nodes.map((n) => {
      const { seed: _s, baseMem: _b, ...rest } = n;
      void _s;
      void _b;
      return { ...rest, loadavg: [...rest.loadavg] as [number, number, number], coreClocks: rest.coreClocks?.slice() };
    });
    return {
      mode: "demo",
      cluster: "homelab",
      nodes,
      guests,
      pools: this.pools.map((p) => ({ ...p })),
      disks: this.disks.map((d) => ({ ...d })),
      tasks: this.recentTasks(60),
      updates: [
        { node: "pve-home", count: 24, pve: "9.1.4" },
        { node: "pve-attic", count: 12, pve: "9.1.4" },
      ],
      capabilities: { powerProfile: true, wifi: true, oci: true, sensors: true, console: false, embeddedConsole: true, oneClick: true },
      profile: this.profile,
      pendingUpdates: this.updateItems.length,
      unprotected: unprotected(guests, this.jobs),
      // The demo keeps machine disks on healthy storage; apps using a folder on a failing pool count.
      atRisk: [...new Set(this.shares.filter((s) => this.pools.some((p) => p.atRisk && p.node === s.node && p.name === s.pool)).flatMap((s) => s.mounts.map((m) => m.guest)))],
      ts: this.nowSec(),
    };
  }

  private recentTasks(limit: number): Task[] {
    return this.tasks
      .map((t) => ({ ...t.task }))
      .sort((a, b) => b.start - a.start)
      .slice(0, limit);
  }

  async history(nodeName: string, timeframe: "hour" | "day"): Promise<RrdPoint[]> {
    this.tick();
    const node = this.node(nodeName);
    const step = timeframe === "hour" ? 60 : 900;
    const count = timeframe === "hour" ? 60 : 96;
    const end = this.nowSec();
    const pts: RrdPoint[] = [];
    for (let i = count - 1; i >= 0; i--) {
      const t = Math.floor((end - i * step) / step) * step;
      if (i === 0) {
        pts.push({ t: end, cpu: node.cpu, memUsed: node.memUsed, memTotal: node.memTotal, netIn: node.netIn, netOut: node.netOut, powerW: node.powerW });
        continue;
      }
      const perf = this.profileAt(t) === "performance";
      const evening = timeframe === "day" ? 0.08 * Math.max(0, Math.sin(((t / 3600) % 24 - 14) / 10 * Math.PI)) : 0;
      const cpu = Math.min(1, Math.max(0.02, node.cpu * 0.7 + 0.07 * smooth(node.seed, t / (step * 6)) + 0.04 * hash(node.seed, t / step) + evening));
      const mem = node.memUsed * (0.97 + 0.03 * smooth(node.seed + 7, t / (step * 10)));
      const net = node.netIn * (0.5 + smooth(node.seed + 3, t / (step * 3)));
      pts.push({
        t,
        cpu,
        memUsed: mem,
        memTotal: node.memTotal,
        netIn: net,
        netOut: net * 0.3,
        powerW: +((perf ? 22 : 8.5) + cpu * (perf ? 26 : 18)).toFixed(1),
      });
    }
    return pts;
  }

  private profileAt(t: number): Profile {
    let p: Profile = "quiet";
    for (const c of this.profileLog) if (c.t <= t) p = c.profile;
    return p;
  }

  async storage(): Promise<StorageView> {
    this.tick();
    return { pools: this.pools.map((p) => ({ ...p })), disks: this.disks.map((d) => ({ ...d })), shares: this.shares.map((s) => ({ ...s, mounts: [...s.mounts] })) };
  }

  // ---------------------------------------------------------------- backups

  /** Pools on a node that take backups (content "backup"). */
  private backupPools(node: string) {
    return this.pools.filter((p) => p.node === node && p.content.includes("backup") && p.active);
  }

  private backupSize(g: SimGuest) {
    return Math.max(256 * MiB, Math.round(g.maxdisk * (0.18 + hash(g.seed, 7) * 0.2)));
  }

  async backups(ref: GuestRef): Promise<BackupsView> {
    this.tick();
    const g = this.guest(ref);
    const pools = this.backupPools(g.node);
    if (!this.backupsBy.has(g.id)) {
      // Three nights of the nightly job, on the first pool that takes backups.
      const night = Math.floor(this.nowSec() / 86400) * 86400 - 5 * 3600;
      const size = this.backupSize(g);
      const list: Backup[] = [];
      if (pools.length && !g.template && nightlyFor(this.jobs, g.node, g.vmid).on)
        for (const k of [1, 2, 3])
          list.push({
            volid: `${pools[0].name}:backup/vzdump-${g.type}-${g.vmid}-night-${k}.tar.zst`,
            storage: pools[0].name,
            time: night - (k - 1) * 86400,
            size: Math.round(size * (1 - k * 0.01)),
            notes: "Nightly backup",
          });
      this.backupsBy.set(g.id, list);
    }
    return {
      backups: [...(this.backupsBy.get(g.id) ?? [])].sort((a, b) => b.time - a.time),
      targets: pools.map((p) => ({ id: p.name, name: p.name, free: p.total - p.used, atRisk: p.atRisk })).sort((a, b) => b.free - a.free),
      nightly: nightlyFor(this.jobs, g.node, g.vmid),
    };
  }

  async setNightly(ref: GuestRef, on: boolean, storage: string): Promise<Nightly> {
    this.tick();
    const g = this.guest(ref);
    const now = nightlyFor(this.jobs, g.node, g.vmid);
    if (now.on && !now.ours) throw badRequest("A backup job made in Proxmox already includes this machine.", "Change it in Proxmox under Datacenter, then Backup.");
    if (now.on === on) return now;
    const mine = this.jobs.find((j) => j.id === NIGHTLY_ID);
    const where = mine?.storage ?? storage;
    if (on && !this.backupPools(g.node).some((p) => p.name === where))
      throw badRequest(`Nightly backups go to ${where}, which ${g.node} can't use for backups.`, "Back this one up with Back up now instead.");
    const list = nextVmids(mine, g.vmid, on);
    this.jobs = this.jobs.filter((j) => j.id !== NIGHTLY_ID);
    if (list.length) this.jobs.push({ id: NIGHTLY_ID, schedule: NIGHTLY_AT, storage: where, vmid: list.join(","), enabled: 1 });
    return nightlyFor(this.jobs, g.node, g.vmid);
  }

  async backupNow(ref: GuestRef, storage: string): Promise<{ task: string }> {
    this.tick();
    const g = this.guest(ref);
    if (g.status === "installing") throw conflict(`${g.name} is still installing. Back it up once it's done.`);
    const pool = this.backupPools(g.node).find((p) => p.name === storage);
    if (!pool) throw badRequest(`${storage} can't hold backups on ${g.node}. Pick another place.`);
    await this.backups(ref);
    const size = this.backupSize(g);
    if (size > pool.total - pool.used) throw conflict(`${pool.name} is too full for a copy of ${g.name}.`, "Free some space or pick another place.");
    const st = this.startTask({
      node: g.node,
      type: "vzdump",
      target: g.id,
      title: taskTitle("vzdump", String(g.vmid), g.name),
      steps: [
        [400, `Starting a backup of ${g.name} to ${pool.name}`, 0.05],
        [1600, g.status === "running" ? "Taking a snapshot so it can keep running" : "It's stopped, so copying it as it is", 0.2],
        [4200, `Copied ${Math.round(size / MiB)} MB`, 0.8],
        [5600, "Backup finished", 1],
      ],
      onDone: () => {
        pool.used += size;
        this.backupsBy.get(g.id)?.push({ volid: `${pool.name}:backup/vzdump-${g.type}-${g.vmid}-${this.nowSec()}.tar.zst`, storage: pool.name, time: this.nowSec(), size, notes: "From the dashboard" });
      },
    });
    return { task: st.task.id };
  }

  async restoreBackup(ref: GuestRef, volid: string): Promise<{ task: string }> {
    this.tick();
    const g = this.guest(ref);
    if (g.template) throw badRequest(`${g.name} is a template. Templates aren't restored.`);
    if (g.status !== "running" && g.status !== "stopped") throw conflict(`${g.name} is busy ${g.status}. Try again in a few seconds.`);
    const b = (await this.backups(ref)).backups.find((x) => x.volid === volid);
    if (!b) throw notFound("That backup is gone. Reopen the machine to see the current list.");
    const wasRunning = g.status === "running";
    const when = new Date(b.time * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
    const steps: [number, string, number?][] = [];
    if (wasRunning) steps.push([500, `Shutting down ${g.name}`, 0.1]);
    steps.push([1800, `Putting back the copy from ${when}`, 0.25], [4600, `  Restored ${Math.round(b.size / MiB)} MB`, 0.85]);
    if (wasRunning) steps.push([5600, `Starting ${g.name} again`, 0.95]);
    steps.push([6200, "Restore finished", 1]);
    g.status = wasRunning ? "stopping" : "stopped";
    const st = this.startTask({
      node: g.node,
      type: "restore",
      target: g.id,
      title: `Restore ${g.name}`,
      steps,
      onDone: () => {
        g.status = wasRunning ? "running" : "stopped";
        if (wasRunning) g.uptime = 0;
      },
    });
    return { task: st.task.id };
  }

  async removedMachines(): Promise<RemovedMachine[]> {
    this.tick();
    return [...this.removed.values()]
      .filter((g) => !this.guests.has(g.id) && this.backupsBy.get(g.id)?.length)
      .map((g) => ({ vmid: g.vmid, node: g.node, type: g.type, name: g.name, backups: [...this.backupsBy.get(g.id)!].sort((a, b) => b.time - a.time) }))
      .sort((a, b) => b.backups[0].time - a.backups[0].time);
  }

  async bringBack(volid: string): Promise<{ task: string; guest: string }> {
    this.tick();
    const g = [...this.removed.values()].find((x) => this.backupsBy.get(x.id)?.some((b) => b.volid === volid));
    if (!g || this.guests.has(g.id)) throw notFound("That backup is gone, or its machine is back already.");
    if (this.bringing.has(g.id)) throw conflict(`${g.name} is already coming back.`);
    const b = this.backupsBy.get(g.id)!.find((x) => x.volid === volid)!;
    const when = new Date(b.time * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
    this.bringing.add(g.id);
    const st = this.startTask({
      node: g.node,
      type: "restore",
      target: g.id,
      title: `Bring back ${g.name}`,
      steps: [
        [400, `Bringing back ${g.name} from the copy of ${when}`, 0.1],
        [3800, `  Restored ${Math.round(b.size / MiB)} MB`, 0.8],
        [4800, `Starting ${g.name}`, 0.95],
        [5600, `${g.name} is running`, 1],
      ],
      onDone: () => {
        this.bringing.delete(g.id);
        this.removed.delete(g.id);
        this.guests.set(g.id, { ...g, status: "running", uptime: 0, createdAt: this.nowSec() });
      },
    });
    return { task: st.task.id, guest: g.id };
  }

  private bringing = new Set<string>();

  async guestLogs(ref: GuestRef): Promise<{ lines: LogLine[]; source: string }> {
    const g = this.guest(ref);
    if (g.status !== "running") {
      return { lines: [{ n: 1, t: `${g.name} is stopped. Start it to see new log lines.` }], source: "journal" };
    }
    const pool = (g.app?.id && APP_LOGS[g.app.id]) || GENERIC_LOGS;
    const now = this.nowSec();
    const lines: LogLine[] = [];
    for (let i = 0; i < 18; i++) {
      const t = now - (18 - i) * 37 - Math.floor(hash(g.seed, i) * 20);
      const d = new Date(t * 1000);
      const stamp = `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 19)}`;
      lines.push({ n: i + 1, t: `${stamp}  ${pool[Math.floor(hash(g.seed + 1, i + Math.floor(now / 37)) * pool.length)]}` });
    }
    if (g.app?.id === "crafty") {
      const d = new Date((now - g.uptime + 40) * 1000).toISOString();
      lines.splice(3, 0, { n: 0, t: `${d.slice(0, 10)} ${d.slice(11, 19)}  [Crafty] INFO: First sign-in: username admin, password Kp4-v7Qe-2mRz (change it after signing in)` });
    }
    lines.forEach((l, i) => (l.n = i + 1));
    return { lines, source: g.type === "lxc" ? "Container journal" : "Guest agent" };
  }

  async task(id: string, since: number): Promise<TaskDetail> {
    this.tick();
    const st = this.tasks.find((t) => t.task.id === id);
    if (!st) throw notFound("That task has expired from the history.");
    const el = this.now() - st.startMs;
    const reached = st.done && st.steps.length === 0 ? [] : st.steps.filter((s) => s.at <= el);
    let all: string[] = reached.map((s) => s.line);
    if (st.done && st.steps.length === 0) all = [`${st.task.title}`, `TASK ${st.task.status === "ok" ? "OK" : `ERROR: ${st.task.exit}`}`];
    else if (st.done) all.push(st.fail ? `TASK ERROR: ${st.fail}` : "TASK OK");
    const lines = all.map((t, i) => ({ n: i + 1, t })).filter((l) => l.n > since);
    return { ...st.task, lines, next: all.length, result: st.done && !st.fail ? st.result : undefined };
  }

  async network(nodeName = "pve-home"): Promise<NetworkView> {
    this.node(nodeName);
    if (nodeName === "pve-attic") {
      return {
        node: nodeName,
        wifi: false,
        interfaces: [
          { name: "enp1s0", kind: "ethernet", active: true, speed: "1 Gbit/s" },
          { name: "vmbr0", kind: "bridge", active: true, address: "192.168.1.41/24", gateway: "192.168.1.1", ports: "enp1s0" },
        ],
      };
    }
    return {
      node: nodeName,
      wifi: true,
      interfaces: [
        { name: "eno1", kind: "ethernet", active: true, speed: "1 Gbit/s" },
        { name: "vmbr0", kind: "bridge", active: true, address: "192.168.1.40/24", gateway: "192.168.1.1", ports: "eno1" },
        { name: "wlp2s0", kind: "wireless", active: !!this.wifi, ssid: this.wifi?.ssid, address: this.wifi?.address ? `${this.wifi.address}/24` : undefined },
      ],
    };
  }

  async wifiScan(nodeName: string): Promise<WifiNetwork[]> {
    this.node(nodeName);
    return WIFI.map((w) => ({ ...w, connected: this.wifi?.ssid === w.ssid }));
  }

  async wifiConnect(nodeName: string, ssid: string, password: string): Promise<{ address: string }> {
    this.node(nodeName);
    const net = WIFI.find((w) => w.ssid === ssid);
    if (!net) throw notFound(`${ssid} is out of range now. Scan again.`);
    if (net.secure && password.length < 8) throw badRequest("Wi-Fi passwords are at least 8 characters. Check it and try again.");
    if (net.secure && password === "wrong-password") throw badRequest(`${ssid} didn't accept that password. Check it and try again.`);
    this.wifi = { ssid, address: "192.168.1.52" };
    return { address: "192.168.1.52" };
  }

  // ---------------------------------------------------------------- writes

  async setProfile(profile: Profile): Promise<void> {
    this.tick();
    this.profile = profile;
    this.profileLog.push({ t: this.nowSec(), profile });
    if (this.profileLog.length > 50) this.profileLog.shift();
  }

  async consoleTicket(ref: GuestRef): Promise<ConsoleTicket> {
    this.tick();
    const g = this.guest(ref);
    if (g.status !== "running") throw conflict(`${g.name} is turned off, so there's no screen to show.`, "Start it, then try again.");
    return { wsPath: "", password: "", demo: true };
  }

  async guestAction(ref: GuestRef, action: GuestAction): Promise<{ task: string }> {
    this.tick();
    const g = this.guest(ref);
    const pfx = g.type === "qemu" ? "qm" : "vz";
    const busy = ["starting", "stopping", "installing"].includes(g.status);
    // Force stop may cut a shutdown short, like Proxmox's overrule-shutdown.
    const cutShort = action === "stop" && g.status === "stopping";
    if (busy && !cutShort) throw conflict(`${g.name} is busy ${g.status}. Try again in a few seconds.`);
    if (action === "start" && g.status === "running") throw conflict(`${g.name} is already running.`);
    if (action !== "start" && g.status !== "running" && !cutShort) throw conflict(`${g.name} isn't running.`);
    if (cutShort) {
      // The shutdown ends now, as Proxmox reports an aborted task.
      for (const st of this.tasks) {
        if (st.done || st.task.target !== g.id || !/shutdown$/.test(st.task.type)) continue;
        const el = this.now() - st.startMs;
        st.steps = st.steps.filter((s) => s.at <= el);
        st.durationMs = el;
        st.fail = "interrupted by signal";
        st.onDone = undefined;
      }
    }

    const line = (s: string) => s;
    if (action === "start") {
      g.status = "starting";
      const st = this.startTask({
        node: g.node,
        type: `${pfx}start`,
        target: g.id,
        title: taskTitle(`${pfx}start`, String(g.vmid), g.name),
        steps: [
          [300, line(`Starting ${g.type === "qemu" ? "VM" : "CT"} ${g.vmid}`)],
          [1400, line(g.type === "qemu" ? "Generating cloud-init and attaching disks" : "Mounting root filesystem"), 0.5],
          [2600, line(`${g.name} is running`), 1],
        ],
        onDone: () => {
          g.status = "running";
          g.uptime = 0;
        },
      });
      return { task: st.task.id };
    }
    if (action === "shutdown" || action === "stop") {
      g.status = "stopping";
      const t = action === "stop" ? 900 : 3200;
      const st = this.startTask({
        node: g.node,
        type: `${pfx}${action}`,
        target: g.id,
        title: taskTitle(`${pfx}${action}`, String(g.vmid), g.name),
        steps: action === "stop" ? [[t, `Stopped ${g.name} immediately`, 1]] : [[400, `Asking ${g.name} to shut down`, 0.2], [t, `${g.name} shut down cleanly`, 1]],
        onDone: () => {
          g.status = "stopped";
        },
      });
      return { task: st.task.id };
    }
    g.status = "stopping";
    const st = this.startTask({
      node: g.node,
      type: `${pfx}reboot`,
      target: g.id,
      title: taskTitle(`${pfx}reboot`, String(g.vmid), g.name),
      steps: [
        [400, `Asking ${g.name} to restart`, 0.2],
        [1800, `${g.name} stopped`, 0.5],
        [3600, `${g.name} is running again`, 1],
      ],
      onStep: (p) => {
        if (p >= 0.5 && g.status === "stopping") {
          g.status = "starting";
          g.uptime = 0;
        }
      },
      onDone: () => {
        g.status = "running";
      },
    });
    return { task: st.task.id };
  }

  async setResources(ref: GuestRef, cores: number, memoryMB: number): Promise<{ needsRestart: boolean }> {
    this.tick();
    const g = this.guest(ref);
    const node = this.node(g.node);
    if (!Number.isInteger(cores) || cores < 1 || cores > node.cores) throw badRequest(`Pick between 1 and ${node.cores} cores. ${node.name} has ${node.cores}.`);
    const mem = memoryMB * MiB;
    if (memoryMB < 128) throw badRequest("Give it at least 128 MB of memory.");
    const free = node.memTotal - node.memUsed + (g.status === "running" ? g.maxmem : 0);
    if (mem > free) throw badRequest(`${node.name} has ${(free / GiB).toFixed(1)} GB free. Pick less memory or stop something first.`);
    const memChanged = Math.abs(mem - g.maxmem) > MiB;
    g.cores = cores;
    g.maxmem = mem;
    if (g.mem > mem) g.mem = mem * 0.9;
    const needsRestart = g.type === "qemu" && g.status === "running" && memChanged;
    this.startTask({
      node: g.node,
      type: `${g.type === "qemu" ? "qm" : "vz"}config`,
      target: g.id,
      title: taskTitle(`${g.type === "qemu" ? "qm" : "vz"}config`, String(g.vmid), g.name),
      steps: [[200, `cores: ${cores}, memory: ${memoryMB} MB`, 1]],
    });
    return { needsRestart };
  }

  async setLauncher(ref: GuestRef, url: string | null): Promise<void> {
    const g = this.guest(ref);
    g.app = { ...g.app, url: url ?? undefined };
  }

  async uninstall(ref: GuestRef): Promise<void> {
    this.tick();
    const g = this.guest(ref);
    if (!g.tags.includes("steroids")) throw badRequest("Only apps installed from the app store can be uninstalled here.", "Remove other machines from the Proxmox page.");
    if (["starting", "stopping", "installing"].includes(g.status)) throw conflict(`${g.name} is busy ${g.status}. Try again in a few seconds.`);
    // Its backups stay, so keep the machine as it was for Bring back.
    if ((await this.backups(ref)).backups.length) this.removed.set(g.id, { ...g });
    this.guests.delete(g.id);
    // Like Proxmox's purge: the machine leaves backup jobs, its backup files stay.
    const mine = this.jobs.find((j) => j.id === NIGHTLY_ID);
    if (mine) {
      const list = nextVmids(mine, g.vmid, false);
      this.jobs = this.jobs.filter((j) => j.id !== NIGHTLY_ID);
      if (list.length) this.jobs.push({ ...mine, vmid: list.join(",") });
    }
    const pfx = g.type === "qemu" ? "qm" : "vz";
    this.startTask({ node: g.node, type: `${pfx}destroy`, target: g.id, title: `Delete ${g.name}`, steps: [[300, `Deleted ${g.name} and its disk`, 1]] });
  }

  async createShare(name: string, pool: string, node: string): Promise<Share> {
    this.tick();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) throw badRequest("Use lowercase letters, numbers, dashes and underscores, up to 32 characters.");
    if (this.shares.some((s) => s.name === name && s.node === node)) throw conflict(`There's already a shared folder called ${name}.`);
    const p = this.pools.find((x) => x.node === node && x.name === pool);
    if (!p) throw badRequest(`There's no pool called ${pool} on ${node}.`);
    if (!["zfspool", "dir", "btrfs"].includes(p.type)) throw badRequest(`${pool} is block storage (${p.type}), so it can't hold a shared folder. Pick a ZFS pool or a directory storage.`);
    const base = p.type === "zfspool" ? `/${p.name}` : p.name === "local" ? "/var/lib/vz/shares" : `/mnt/${p.name}`;
    const share: Share = { id: `${node}-${name}`, name, node, hostPath: `${base}/${name}`, pool, used: 0, mounts: [] };
    this.shares.push(share);
    return share;
  }

  async attachShare(shareId: string, ref: GuestRef, path: string): Promise<{ needsRestart: boolean }> {
    this.tick();
    const share = this.shares.find((s) => s.id === shareId);
    if (!share) throw notFound("That shared folder no longer exists.");
    const g = this.guest(ref);
    if (g.type !== "lxc") throw badRequest("Shared folders attach to containers. For a virtual machine, share the folder over the network with Samba instead.");
    if (g.node !== share.node) throw badRequest(`${share.name} lives on ${share.node}, and ${g.name} runs on ${g.node}. Pick an app on the same machine.`);
    if (!/^\/[A-Za-z0-9._/-]*$/.test(path) || path.includes("..")) throw badRequest("Use an absolute path inside the app, such as /media.");
    if (share.mounts.some((m) => m.guest === g.id)) throw conflict(`${g.name} already has ${share.name}.`);
    share.mounts.push({ guest: g.id, guestName: g.name, path });
    return { needsRestart: g.status === "running" };
  }

  async installOptions(appId: string): Promise<InstallOptions> {
    this.tick();
    if (!CATALOG_BY_ID[appId] && !(await findStoreApp(appId))) throw notFound("That app isn't in the catalog.");
    return {
      nodes: this.nodes.map((n) => ({ name: n.name, cores: n.cores, memFree: n.memTotal - n.memUsed, memTotal: n.memTotal })),
      storages: this.pools
        .filter((p) => p.content.includes("rootdir") || p.content.includes("images"))
        .map((p) => ({ id: p.id, node: p.node, name: p.name, free: p.total - p.used, total: p.total, atRisk: p.atRisk })),
      bridges: ["vmbr0"],
      nextId: this.nextId(),
      oci: true,
      shares: this.shares.map((s) => ({ ...s, mounts: [...s.mounts] })),
      isos: [{ volid: "local:iso/debian-13.1.0-amd64-netinst.iso", name: "debian-13.1.0-amd64-netinst.iso", node: "pve-attic" }],
      // The demo never downloads anything, but shows what the real host offers.
      latestIso:
        appId === "truenas"
          ? { name: "TrueNAS-SCALE-25.10.8.iso", url: "https://download.sys.truenas.net/TrueNAS-SCALE-Goldeye/25.10.8/TrueNAS-SCALE-25.10.8.iso", version: "25.10.8" }
          : appId === "openmediavault"
            ? { name: "openmediavault_8.3.1-amd64.iso", url: "https://downloads.sourceforge.net/project/openmediavault/iso/8.3.1/openmediavault_8.3.1-amd64.iso", version: "8.3.1" }
            : appId === "ubuntu-desktop"
              ? { name: "ubuntu-26.04.1-desktop-amd64.iso", url: "https://releases.ubuntu.com/26.04/ubuntu-26.04.1-desktop-amd64.iso", version: "26.04.1" }
              : undefined,
    };
  }

  /** IDs that still have backups, from machines that exist or were removed. A new machine shouldn't reuse one. */
  private backupIds() {
    return new Set([...this.backupsBy.entries()].filter(([, l]) => l.length).map(([id]) => Number(id.split("/")[2])));
  }

  private nextId() {
    let id = 100;
    const used = new Set([...this.guests.values()].map((g) => g.vmid));
    const backed = this.backupIds();
    while (used.has(id) || backed.has(id)) id++;
    return id;
  }

  async install(req: InstallRequest): Promise<{ task: string; guest: string }> {
    this.tick();
    const app: CatalogApp | undefined = CATALOG_BY_ID[req.app] ?? (await findStoreApp(req.app));
    if (!app) throw notFound("That app isn't in the catalog.");
    const name = (req.name ?? "").trim();
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u.test(name)) throw badRequest("Names start with a letter or number and can be up to 40 characters.");
    const node = this.node(req.node);
    const pool = this.pools.find((p) => p.node === node.name && p.name === req.storage);
    if (!pool) throw badRequest(`Pick a storage pool on ${node.name}.`);
    if ([...this.guests.values()].some((g) => g.name.toLowerCase() === name.toLowerCase())) throw conflict(`Something is already called ${name}. Pick another name.`);
    const vmid = req.vmid ?? this.nextId();
    if (vmid < 100 || vmid > 999999999) throw badRequest("IDs run from 100 to 999999999.");
    if ([...this.guests.values()].some((g) => g.vmid === vmid)) throw conflict(`ID ${vmid} is taken. Leave it empty to use the next free one.`);
    if (this.backupIds().has(vmid)) throw conflict(`ID ${vmid} still has backups of a removed machine. Leave it empty to use the next free one.`);
    if (!Number.isInteger(req.cores) || req.cores < 1 || req.cores > node.cores) throw badRequest(`Pick between 1 and ${node.cores} cores.`);
    const memFree = node.memTotal - node.memUsed;
    if (req.memoryMB * MiB > memFree) throw badRequest(`${node.name} has ${(memFree / GiB).toFixed(1)} GB of memory free. Pick a smaller size or another machine.`);
    if (req.diskGB * GiB > pool.total - pool.used) throw badRequest(`${pool.name} has ${((pool.total - pool.used) / GiB).toFixed(0)} GB free. Pick a smaller disk or another pool.`);
    if (req.ip && !/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(req.ip)) throw badRequest("Write the address with its prefix, such as 192.168.1.60/24.");
    const share = req.share ? this.shares.find((s) => s.id === req.share!.id) : undefined;
    if (req.share && !share) throw badRequest("That shared folder no longer exists.");

    const type = app.kind === "vm-iso" ? "qemu" : "lxc";
    const id = guestId({ node: node.name, type, vmid });
    const ip = req.ip ? req.ip.split("/")[0] : `192.168.1.${60 + (vmid % 120)}`;
    const url = appUrl(app, ip, req.webPort);
    const guest: SimGuest = {
      id,
      vmid,
      node: node.name,
      type,
      name,
      status: "installing",
      cpu: 0,
      cores: req.cores,
      mem: 0,
      maxmem: req.memoryMB * MiB,
      disk: 0,
      maxdisk: req.diskGB * GiB,
      netIn: 0,
      netOut: 0,
      uptime: 0,
      tags: ["steroids", `app-${app.id}`],
      template: false,
      app: { id: app.id, url, iconUrl: app.iconUrl },
      ip: undefined,
      progress: 0,
      onboot: req.onboot ?? true,
      load: { cpu: 0.03, cpuVar: 0.06, mem: 0.35, net: 20e3 },
      seed: vmid,
      createdAt: this.nowSec(),
    };
    this.guests.set(id, guest);
    pool.used += req.diskGB * GiB * 0.1;

    const pfx = type === "qemu" ? "qm" : "vz";
    const steps: [number, string, number?][] = [];
    let at = 0;
    const add = (ms: number, line: string, p?: number) => {
      at += ms;
      steps.push([at, line, p]);
    };
    if (app.kind === "oci") {
      add(300, `Pulling ${app.image} into local:vztmpl`, 0.02);
      const layers = 5;
      for (let i = 1; i <= layers; i++) add(650, `Layer ${i} of ${layers}: ${(18 + i * 23 + (vmid % 9)).toFixed(0)} MB downloaded`, 0.05 + (0.4 * i) / layers);
      add(500, `Saved ${app.id}_latest.tar`, 0.48);
    } else if (app.kind === "compose") {
      add(300, "Using template debian-13-standard_13.1-2_amd64.tar.zst", 0.05);
    } else {
      const file = req.isoUrl ? decodeURIComponent(new URL(req.isoUrl).pathname.split("/").pop() ?? "installer.iso") : (req.iso?.split("/").pop() ?? app.isoFile);
      if (req.isoUrl) for (let i = 1; i <= 4; i++) add(600, `Downloading ${file}: ${i * 25}%`, 0.05 + 0.08 * i);
      add(300, `Using installer ${file} from local:iso`, 0.4);
    }
    add(700, `Creating ${type === "qemu" ? "VM" : "container"} ${vmid} on ${pool.name} (${req.diskGB} GB)`, 0.56);
    if (type === "qemu" && app.dataDiskGB && req.dataDiskGB) add(400, `Adding a ${req.dataDiskGB} GB disk for your files`, 0.58);
    if (app.vm) add(400, `Windows hardware: UEFI firmware${app.vm.os === "win11" ? ", secure boot and a TPM 2.0 chip" : ""}, SATA disk, Intel network card`, 0.59);
    add(600, `Cores ${req.cores}, memory ${req.memoryMB} MB${type === "lxc" ? ", unprivileged" : ""}`, 0.6);
    add(500, `Network: eth0 on ${req.bridge ?? "vmbr0"}, ${req.ip ? `address ${req.ip}` : "address from DHCP"}`, 0.64);
    if (share) add(400, `Mounting shared folder ${share.name} (${share.hostPath}) at ${req.share!.path}`, 0.67);
    add(700, `Starting ${name}`, 0.72);
    add(600, `Got address ${ip}`, 0.78);
    if (app.kind === "compose") {
      add(900, "Installing Docker inside the container", 0.85);
      add(900, "Starting the app's containers", 0.92);
    }
    if (app.web) {
      add(900, `Waiting for ${app.name} to answer on port ${req.webPort ?? app.web.port}`, 0.94);
      add(1200, `${app.name} answered. Ready at ${url}`, 1);
    } else if (type === "qemu") {
      add(1200, `${app.name} is booting its installer. Open its screen to finish setup.`, 1);
    } else {
      add(1200, `${app.name} is running. Players connect to ${ip}`, 1);
    }

    const st = this.startTask({
      node: node.name,
      type: `${pfx}create`,
      target: id,
      title: `Install ${app.name}`,
      steps,
      onStep: (p) => {
        guest.progress = p;
        if (p >= 0.72 && !guest.ip) guest.ip = ip;
      },
      onDone: () => {
        guest.status = "running";
        guest.progress = undefined;
        guest.ip = ip;
        guest.uptime = 0;
        if (share) share.mounts.push({ guest: id, guestName: name, path: req.share!.path });
      },
      result: { guest: id, url },
    });
    return { task: st.task.id, guest: id };
  }
}

/** One demo lab per server process; survives hot reloads in development. */
export function demoLab(): DemoLab {
  const g = globalThis as unknown as { __steroidsDemo?: DemoLab };
  if (!g.__steroidsDemo) g.__steroidsDemo = new DemoLab();
  return g.__steroidsDemo;
}
