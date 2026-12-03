import "server-only";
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
  NetInterface,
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
  UpdatesView,
  WifiNetwork,
} from "@/lib/types";
import * as appUpdates from "./updates";
import { latestIso } from "./isos";
import { leafNames, storageDisks, type RawDiskEntry, type StorageDef, type VolumeGroup, type ZfsPool } from "./diskmap";
import { cachedStoreApp, findStoreApp } from "../store/casaos";
import { CATALOG_BY_ID, PREPARE, appUrl, dockerSetup, guessApp, type CatalogApp } from "@/lib/catalog";
import { callHelper, helperAvailable } from "./helper";
import { parseUpid, taskTitle } from "@/lib/tasks";
import { BRAND } from "@/lib/brand";
import { andList } from "@/lib/format";
import { guestId, hostnameFrom, parseGuestId, type Adapter } from "../adapter";
import { HttpError, badRequest, conflict, notFound, unsupported } from "../errors";
import { NIGHTLY_AT, NIGHTLY_ID, NIGHTLY_KEEP, hostFolders, nameFromNotes, nextVmids, nightlyFor, parseBackupConfig, restoreBlocker, unprotected, type BackupJob } from "../backupjobs";
import { loadConfig, saveConfig, type ProxmoxConn, type ShareDef } from "../config";
import { PveClient, type SignedIn } from "./client";
import * as power from "./power";
import os from "node:os";
import http from "node:http";
import https from "node:https";

/* ------------------------------------------------------------------ raw API shapes */

interface RawResource {
  id: string;
  type: "qemu" | "lxc" | "node" | "storage" | "sdn" | "pool" | string;
  node?: string;
  vmid?: number;
  name?: string;
  status?: string;
  cpu?: number;
  maxcpu?: number;
  mem?: number;
  maxmem?: number;
  disk?: number;
  maxdisk?: number;
  netin?: number;
  netout?: number;
  uptime?: number;
  tags?: string;
  template?: number;
  lock?: string;
  storage?: string;
  plugintype?: string;
  content?: string;
  shared?: number;
}

interface RawNodeStatus {
  cpu: number;
  cpuinfo?: { model?: string; cpus?: number };
  memory?: { used: number; total: number };
  rootfs?: { used: number; total: number };
  uptime?: number;
  loadavg?: string[];
  pveversion?: string;
}

interface RawTask {
  upid: string;
  node: string;
  type: string;
  id?: string;
  user: string;
  starttime: number;
  endtime?: number;
  status?: string;
}

interface Job {
  detail: TaskDetail;
  all: string[];
}

/** Poll an app's address until anything answers (any HTTP status counts), or give up. */
async function waitForHttp(url: string, timeoutMs: number): Promise<boolean> {
  const lib = url.startsWith("https:") ? https : http;
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const ok = await new Promise<boolean>((resolve) => {
      const req = lib.get(url, { timeout: 4000, rejectUnauthorized: false }, (res) => {
        res.resume();
        resolve(true);
      });
      req.on("timeout", () => req.destroy());
      req.on("error", () => resolve(false));
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

function versionAtLeast(v: string, major: number, minor: number) {
  const m = /(\d+)\.(\d+)/.exec(v);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a > major || (a === major && b >= minor);
}

function mapStatus(r: RawResource): GuestStatus {
  if (r.lock === "create") return "installing";
  if (r.status === "running") return "running";
  if (r.status === "stopped") return "stopped";
  if (r.status === "paused" || r.status === "suspended") return "paused";
  return "unknown";
}

function splitTags(t?: string) {
  return (t ?? "").split(/[;, ]+/).filter(Boolean);
}

/** Machines with a restore in progress, so a second one can't start on top. */
const restoring = new Set<string>();

const jobs: Map<string, Job> = ((globalThis as unknown as { __steroidsJobs?: Map<string, Job> }).__steroidsJobs ??= new Map());

/* ------------------------------------------------------------------ adapter */

/**
 * The disks, network card and firmware for an app's virtual machine. Linux gets Proxmox's fast virtio hardware.
 * Windows has no drivers for that during setup, so it gets a SATA disk and an Intel e1000 card, which it knows out of
 * the box, plus UEFI; Windows 11 also gets secure boot keys and a TPM 2.0 chip, which it requires. Exported for tests.
 */
export function vmHardware(app: CatalogApp, storage: string, diskGB: number, dataDiskGB: number | undefined, bridge: string): Record<string, string | number> {
  if (app.vm) {
    const win11 = app.vm.os === "win11";
    return {
      ostype: app.vm.os,
      machine: "q35",
      bios: "ovmf",
      efidisk0: `${storage}:1,efitype=4m${win11 ? ",pre-enrolled-keys=1" : ""}`,
      ...(win11 ? { tpmstate0: `${storage}:1,version=v2.0` } : {}),
      sata0: `${storage}:${diskGB}`,
      net0: `e1000,bridge=${bridge}`,
      boot: "order=sata0;ide2",
    };
  }
  return {
    ostype: "l26",
    scsihw: "virtio-scsi-single",
    scsi0: `${storage}:${diskGB},iothread=1`,
    // NAS systems install onto the first disk and keep your files on a second one.
    ...(app.dataDiskGB && dataDiskGB ? { scsi1: `${storage}:${dataDiskGB},iothread=1` } : {}),
    net0: `virtio,bridge=${bridge}`,
    boot: "order=scsi0;ide2",
  };
}

/** The helper's sign-in for screens, reused for an hour (Proxmox accepts it for two). */
let screenSignIn: { at: number; auth: SignedIn } | null = null;
async function screenAuth(fresh = false): Promise<SignedIn> {
  if (!fresh && screenSignIn && Date.now() - screenSignIn.at < 60 * 60 * 1000) return screenSignIn.auth;
  const r = await callHelper<{ ticket: string; csrf: string }>({ op: "screenAuth" }, undefined, 20_000);
  screenSignIn = { at: Date.now(), auth: { ticket: r.ticket, csrf: r.csrf } };
  return screenSignIn.auth;
}

export class RealAdapter implements Adapter {
  readonly mode = "proxmox" as const;
  readonly client: PveClient;
  private prevNet = new Map<string, { t: number; netin: number; netout: number }>();
  private ipCache = new Map<string, { ip?: string; at: number }>();
  private cache = new Map<string, { at: number; value: unknown }>();
  private version = "";

  constructor(private conn: ProxmoxConn) {
    this.client = new PveClient(conn);
  }

  /** Small TTL cache for calls that are slow or rarely change. */
  private async cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
    const value = await fn();
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  private async pveVersion(): Promise<string> {
    if (!this.version) {
      const v = await this.client.get<{ version: string }>("/version");
      this.version = v.version;
    }
    return this.version;
  }

  /* -------------------------------------------------------------- reads */

  async overview(): Promise<Overview> {
    const local = power.isLocalHost(this.conn.host);
    const [resources, rawTasks, version, cfg, canPower, profile] = await Promise.all([
      this.client.get<RawResource[]>("/cluster/resources"),
      this.client.get<RawTask[]>("/cluster/tasks").catch(() => [] as RawTask[]),
      this.pveVersion(),
      loadConfig(),
      local ? power.available() : false,
      local ? power.current() : ("quiet" as const),
    ]);
    const now = Date.now() / 1000;

    const nodeRes = resources.filter((r) => r.type === "node");
    const nodes: NodeInfo[] = await Promise.all(
      nodeRes.map(async (r) => {
        const name = r.node!;
        const online = r.status === "online";
        let st: RawNodeStatus | null = null;
        let net = { netin: 0, netout: 0 };
        if (online) {
          [st, net] = await Promise.all([
            this.client.get<RawNodeStatus>(`/nodes/${name}/status`).catch(() => null),
            this.cached(`net:${name}`, 30_000, async () => {
              const pts = await this.client.get<{ netin?: number; netout?: number }[]>(`/nodes/${name}/rrddata`, { timeframe: "hour", cf: "AVERAGE" });
              const last = [...pts].reverse().find((p) => p.netin != null);
              return { netin: last?.netin ?? 0, netout: last?.netout ?? 0 };
            }).catch(() => ({ netin: 0, netout: 0 })),
          ]);
        }
        const la = (st?.loadavg ?? ["0", "0", "0"]).map(Number) as [number, number, number];
        return {
          name,
          online,
          cpuModel: st?.cpuinfo?.model ?? "Unknown processor",
          cores: st?.cpuinfo?.cpus ?? r.maxcpu ?? 0,
          cpu: st?.cpu ?? r.cpu ?? 0,
          memUsed: st?.memory?.used ?? r.mem ?? 0,
          memTotal: st?.memory?.total ?? r.maxmem ?? 0,
          rootUsed: st?.rootfs?.used ?? r.disk ?? 0,
          rootTotal: st?.rootfs?.total ?? r.maxdisk ?? 0,
          uptime: st?.uptime ?? r.uptime ?? 0,
          netIn: net.netin,
          netOut: net.netout,
          pveVersion: (st?.pveversion?.split("/")[1] ?? version) || version,
          loadavg: la,
        };
      }),
    );

    const guests: Guest[] = resources
      .filter((r) => (r.type === "qemu" || r.type === "lxc") && r.vmid != null)
      // The helper's Docker-ready base is plumbing, not one of your machines.
      .filter((r) => !(r.template && splitTags(r.tags).includes("steroids-base")))
      .map((r) => {
        const ref: GuestRef = { node: r.node!, type: r.type as "qemu" | "lxc", vmid: r.vmid! };
        const id = guestId(ref);
        const tags = splitTags(r.tags);
        const name = r.name ?? `${r.type === "qemu" ? "VM" : "CT"} ${r.vmid}`;
        const storeTag = tags.find((t) => t.startsWith("app-casaos-"));
        const app = r.template ? undefined : ((storeTag && cachedStoreApp(storeTag.slice(4))) || guessApp(name, tags));
        // netin/netout are byte counters; turn them into rates between polls.
        const prev = this.prevNet.get(id);
        let netIn = 0;
        let netOut = 0;
        if (prev && r.netin != null && r.netout != null && now > prev.t) {
          netIn = Math.max(0, (r.netin - prev.netin) / (now - prev.t));
          netOut = Math.max(0, (r.netout - prev.netout) / (now - prev.t));
        }
        if (r.netin != null && r.netout != null) this.prevNet.set(id, { t: now, netin: r.netin, netout: r.netout });
        const ip = this.ipCache.get(id)?.ip;
        const status = mapStatus(r);
        if (app && status === "running") this.refreshIp(ref);
        const maxcpu = r.maxcpu ?? 1;
        return {
          id,
          vmid: r.vmid!,
          node: r.node!,
          type: ref.type,
          name,
          status,
          cpu: r.cpu ?? 0,
          cores: maxcpu,
          mem: r.mem ?? 0,
          maxmem: r.maxmem ?? 0,
          disk: r.disk ?? 0,
          maxdisk: r.maxdisk ?? 0,
          netIn,
          netOut,
          uptime: r.uptime ?? 0,
          tags,
          template: !!r.template,
          ip,
          app: app ? { id: app.id, url: cfg.launchers[id] ?? appUrl(app, ip), iconUrl: app.iconUrl } : cfg.launchers[id] ? { url: cfg.launchers[id] } : undefined,
        };
      })
      .sort((a, b) => a.vmid - b.vmid);

    const pools: StoragePool[] = resources.filter((r) => r.type === "storage").map((r) => this.mapPool(r));

    const disks = (await Promise.all(nodes.filter((n) => n.online).map((n) => this.nodeDisks(n.name)))).flat();
    // A pool is at risk when a disk under it fails. A pool whose disks can't be traced counts a failing
    // disk on its node that can't be traced either. Network storage lives elsewhere.
    for (const p of pools) {
      const failing = disks.filter((d) => d.node === p.node && d.health === "failed");
      const traced = disks.some((d) => d.node === p.node && d.pools?.includes(p.name));
      p.atRisk = !p.shared && (traced ? failing.some((d) => d.pools?.includes(p.name)) : failing.some((d) => !d.pools?.length));
    }

    const names = new Map(guests.map((g) => [`${g.vmid}`, g.name]));
    // Console sessions (someone has a shell or VNC open) are tasks to Proxmox but not work to a person.
    const CONSOLE = /^(vncproxy|vncshell|termproxy|spiceproxy|spiceshell)$/;
    const tasks: Task[] = rawTasks
      .filter((t) => !CONSOLE.test(t.type))
      .slice(0, 60)
      .map((t) => this.mapTask(t, names, guests));

    const updates = await Promise.all(
      nodes
        .filter((n) => n.online)
        .map((n) =>
          this.cached(`apt:${n.name}`, 30 * 60_000, async () => {
            const list = await this.client.get<{ Package: string; Version: string }[]>(`/nodes/${n.name}/apt/update`);
            const pve = list.find((p) => p.Package === "pve-manager")?.Version;
            return { node: n.name, count: list.length, pve };
          }).catch(() => ({ node: n.name, count: 0 })),
        ),
    );

    let cluster = "";
    try {
      const cs = await this.cached("cluster", 5 * 60_000, () => this.client.get<{ type: string; name: string }[]>("/cluster/status"));
      cluster = cs.find((c) => c.type === "cluster")?.name ?? "";
    } catch {
      /* single node without a cluster */
    }

    return {
      mode: "proxmox",
      cluster: cluster || nodes[0]?.name || "proxmox",
      nodes,
      guests,
      pools,
      disks,
      tasks,
      updates,
      capabilities: { powerProfile: canPower, wifi: false, oci: versionAtLeast(version, 9, 1), sensors: false, console: true, embeddedConsole: this.embeddedConsole(), oneClick: this.helperReady() },
      profile,
      pendingUpdates: this.helperReady() ? (appUpdates.schedule(this.localNode()), this.warmBase(), appUpdates.pendingCount()) : 0,
      // A failed read is cached too (as null), so a missing permission doesn't cost a request on every poll.
      unprotected: await this.cached("backupjobs", 60_000, () => this.client.get<BackupJob[]>("/cluster/backup").catch(() => null)).then((jobs) =>
        jobs ? unprotected(guests, jobs) : undefined,
      ),
      atRisk: pools.some((p) => p.atRisk) ? await this.atRiskGuests(pools, guests) : [],
      ts: Math.floor(now),
    };
  }

  /** Pools on a failing disk, with the machines that keep a disk there. Other pools as they are. */
  private poolGuests(pools: StoragePool[], guests: Guest[]): Promise<StoragePool[]> {
    return Promise.all(
      pools.map(async (p) => {
        if (!p.atRisk || !p.content.some((c) => c === "images" || c === "rootdir")) return p;
        const vols = await this.cached(`vols:${p.id}`, 60_000, () =>
          this.client.get<{ vmid?: number; content?: string }[]>(`/nodes/${p.node}/storage/${encodeURIComponent(p.name)}/content`).catch(() => []),
        );
        // Disks only: a backup stored here doesn't mean the machine runs from here.
        const ids = new Set(vols.filter((v) => v.content === "images" || v.content === "rootdir").map((v) => Number(v.vmid)).filter(Boolean));
        return { ...p, guests: guests.filter((g) => g.node === p.node && ids.has(g.vmid)).map((g) => g.id) };
      }),
    );
  }

  /** Machines with a disk, or a shared folder, on a pool whose disk is failing. */
  private async atRiskGuests(pools: StoragePool[], guests: Guest[]): Promise<string[]> {
    try {
      const risky = (await this.poolGuests(pools, guests)).filter((p) => p.atRisk);
      const shares = await this.shares(guests);
      const viaShare = shares
        .filter((s) => risky.some((p) => p.node === s.node && (s.pool === p.name || s.hostPath.startsWith(`/${p.name}/`))))
        .flatMap((s) => s.mounts.map((m) => m.guest));
      return [...new Set([...risky.flatMap((p) => p.guests ?? []), ...viaShare])];
    } catch {
      return [];
    }
  }

  private mapPool(r: RawResource): StoragePool {
    return {
      id: `${r.node}/${r.storage}`,
      node: r.node!,
      name: r.storage!,
      type: r.plugintype ?? "unknown",
      content: (r.content ?? "").split(",").filter(Boolean),
      used: r.disk ?? 0,
      total: r.maxdisk ?? 0,
      active: r.status === "available",
      shared: !!r.shared,
    };
  }

  private mapTask(t: RawTask, names: Map<string, string>, guests: Guest[]): Task {
    const g = t.id ? guests.find((x) => String(x.vmid) === t.id) : undefined;
    const running = t.endtime == null && t.status == null;
    return {
      id: t.upid,
      node: t.node,
      type: t.type,
      target: g?.id,
      title: taskTitle(t.type, t.id || undefined, t.id ? names.get(t.id) : undefined),
      user: t.user,
      start: t.starttime,
      end: t.endtime,
      status: running ? "running" : t.status === "OK" ? "ok" : t.status?.startsWith("WARNINGS") ? "ok" : "error",
      exit: t.status,
    };
  }

  /** Which disks each storage on a node sits on. Best effort: an empty map when the layout can't be read. */
  private async nodeLayout(node: string, entries: RawDiskEntry[]): Promise<Map<string, Set<string>>> {
    try {
      const [defs, zlist, lvm] = await Promise.all([
        this.cached("storagecfg", 5 * 60_000, () => this.client.get<StorageDef[]>("/storage")),
        this.client.get<{ name: string }[]>(`/nodes/${node}/disks/zfs`).catch(() => []),
        this.client.get<{ children?: { name?: string; leaf?: number; children?: unknown[] }[] }>(`/nodes/${node}/disks/lvm`).catch(() => ({ children: [] })),
      ]);
      const zfs: ZfsPool[] = await Promise.all(
        zlist.map((z) =>
          this.client
            .get<{ name?: string; children?: unknown[] }>(`/nodes/${node}/disks/zfs/${encodeURIComponent(z.name)}`)
            .then((t) => ({ name: z.name, leaves: leafNames(t) }))
            .catch(() => ({ name: z.name, leaves: [] })),
        ),
      );
      const vgs: VolumeGroup[] = (lvm.children ?? []).map((v) => ({ name: v.name ?? "", pvs: leafNames(v) }));
      return storageDisks(entries, defs, zfs, vgs);
    } catch {
      return new Map();
    }
  }

  private nodeDisks(node: string): Promise<Disk[]> {
    return this.cached(`disks:${node}`, 5 * 60_000, async () => {
      type Row = { devpath: string; parent?: string; by_id_link?: string; model?: string; serial?: string; size: number; type?: string; health?: string; wearout?: number | string; used?: string };
      // Partitions let LVM and ZFS members be traced to their disk; Proxmox before 7 doesn't list them.
      const all = await this.client.get<Row[]>(`/nodes/${node}/disks/list?include-partitions=1`).catch(() => this.client.get<Row[]>(`/nodes/${node}/disks/list`));
      const layout = await this.nodeLayout(node, all);
      const list = all.filter((d) => !d.parent);
      // "local" at /var/lib/vz is the installer's own: the disk Proxmox itself runs from.
      const holds = (names: string[]) => {
        const parts = [...(names.includes("local") ? ["Proxmox VE"] : []), ...names.filter((n) => n !== "local")];
        return parts.length ? andList(parts) : undefined;
      };
      return list.map((d): Disk => {
        const pools = [...layout].filter(([, set]) => set.has(d.devpath)).map(([name]) => name);
        const h = (d.health ?? "").toUpperCase();
        const kind = (["ssd", "hdd", "nvme", "usb"].includes(d.type ?? "") ? d.type : "unknown") as Disk["kind"];
        return {
          node,
          dev: d.devpath,
          model: d.model ?? "Unknown disk",
          serial: d.serial,
          size: d.size,
          kind,
          health: h === "PASSED" || h === "OK" ? "ok" : h === "FAILED" ? "failed" : "unknown",
          // Proxmox reports the normalised SMART wear value: percent of life left.
          wearout: typeof d.wearout === "number" ? d.wearout : undefined,
          usedBy: holds(pools) ?? (d.used && d.used !== "partitions" ? d.used : undefined),
          pools,
          note: h === "FAILED" ? "Its own health check says it's failing. Copy anything important off it and replace it." : undefined,
        };
      });
    }).catch(() => []);
  }

  /** Look up a guest's address in the background; the next poll picks it up. */
  private refreshIp(ref: GuestRef) {
    const id = guestId(ref);
    const hit = this.ipCache.get(id);
    if (hit && Date.now() - hit.at < 60_000) return;
    this.ipCache.set(id, { ip: hit?.ip, at: Date.now() });
    this.lookupIp(ref)
      .then((ip) => this.ipCache.set(id, { ip: ip ?? hit?.ip, at: Date.now() }))
      .catch(() => undefined);
  }

  /** The root helper is there when the dashboard runs on the node itself and the installer set it up. */
  private helperReady(node?: string): boolean {
    if (node && node !== os.hostname().split(".")[0]) return false;
    return power.isLocalHost(this.conn.host) && helperAvailable();
  }

  private async waitForIp(node: string, vmid: number, gid: string, log: (t: string, p?: number) => void): Promise<string | undefined> {
    log("Waiting for an address", 0.88);
    let ip: string | undefined;
    for (let i = 0; i < 30 && !ip; i++) {
      ip = await this.lookupIp({ node, type: "lxc", vmid }).catch(() => undefined);
      if (!ip) await new Promise((r) => setTimeout(r, 1000));
    }
    if (ip) {
      this.ipCache.set(gid, { ip, at: Date.now() });
      log(`Got address ${ip}`, 0.92);
    } else log("No address yet. Check your router's DHCP leases if it doesn't show up.", 0.92);
    return ip;
  }

  private async lookupIp(ref: GuestRef): Promise<string | undefined> {
    const isV4 = (s: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) && !s.startsWith("127.");
    if (ref.type === "lxc") {
      const ifs = await this.client.get<{ name: string; inet?: string }[]>(`/nodes/${ref.node}/lxc/${ref.vmid}/interfaces`);
      const hit = ifs.find((i) => i.name !== "lo" && i.inet && isV4(i.inet.split("/")[0]));
      return hit?.inet?.split("/")[0];
    }
    const r = await this.client.get<{ result: { name: string; "ip-addresses"?: { "ip-address": string; "ip-address-type": string }[] }[] }>(
      `/nodes/${ref.node}/qemu/${ref.vmid}/agent/network-get-interfaces`,
    );
    for (const i of r.result ?? []) {
      if (i.name === "lo") continue;
      const a = i["ip-addresses"]?.find((x) => x["ip-address-type"] === "ipv4" && isV4(x["ip-address"]));
      if (a) return a["ip-address"];
    }
    return undefined;
  }

  async history(node: string, timeframe: "hour" | "day"): Promise<RrdPoint[]> {
    const pts = await this.client.get<{ time: number; cpu?: number; memused?: number; memtotal?: number; netin?: number; netout?: number }[]>(`/nodes/${node}/rrddata`, {
      timeframe,
      cf: "AVERAGE",
    });
    return pts
      .filter((p) => p.cpu != null)
      .map((p) => ({ t: p.time, cpu: p.cpu ?? 0, memUsed: p.memused ?? 0, memTotal: p.memtotal ?? 0, netIn: p.netin ?? 0, netOut: p.netout ?? 0 }));
  }

  async guestLogs(ref: GuestRef): Promise<{ lines: LogLine[]; source: string }> {
    // Apps the helper installed: show the app's own output, which is where first passwords and errors appear.
    if (ref.type === "lxc" && this.helperReady(ref.node)) {
      const own = await callHelper<{ text: string }>({ op: "logs", vmid: ref.vmid }, undefined, 40000).catch(() => null);
      if (own) {
        const lines = own.text.split(/\r?\n/).filter((l) => l.trim()).slice(-200).map((t, i) => ({ n: i + 1, t }));
        if (!lines.length) lines.push({ n: 1, t: "The app hasn't written anything yet." });
        return { lines, source: "The app's own output, newest at the bottom." };
      }
    }
    const list = await this.client.get<RawTask[]>(`/nodes/${ref.node}/tasks`, { vmid: ref.vmid, limit: 30 });
    const lines = list.map((t, i) => {
      const d = new Date(t.starttime * 1000).toISOString();
      const status = t.endtime == null ? "running" : t.status === "OK" ? "OK" : t.status ?? "";
      return { n: i + 1, t: `${d.slice(0, 10)} ${d.slice(11, 19)}  ${taskTitle(t.type, String(ref.vmid))}  ${status}` };
    });
    if (!lines.length) lines.push({ n: 1, t: "No Proxmox tasks have touched this guest yet." });
    return { lines, source: "Proxmox task history. The app's own logs live inside the guest; open its console to read them." };
  }

  async storage(): Promise<StorageView> {
    const ov = await this.overview();
    // For pools on a failing disk, which machines keep a disk there (the page names them).
    const pools = await this.poolGuests(ov.pools, ov.guests);
    return { pools, disks: ov.disks, shares: await this.shares(ov.guests) };
  }

  private async shares(guests: Guest[]): Promise<Share[]> {
    const cfg = await loadConfig();
    const defs: ShareDef[] = [...cfg.shares];
    const mounts = new Map<string, { guest: string; guestName: string; path: string }[]>();
    const cts = guests.filter((g) => g.type === "lxc" && !g.template);
    const configs = await this.cached(`ctcfg`, 60_000, () =>
      Promise.all(cts.map((g) => this.client.get<Record<string, string | number>>(`/nodes/${g.node}/lxc/${g.vmid}/config`).then((c) => ({ g, c })).catch(() => null))),
    );
    for (const item of configs) {
      if (!item) continue;
      for (const [k, v] of Object.entries(item.c)) {
        if (!/^mp\d+$/.test(k) || typeof v !== "string") continue;
        const [src, ...opts] = v.split(",");
        if (!src.startsWith("/")) continue; // storage-backed volume, not a bind mount
        const mp = opts.find((o) => o.startsWith("mp="))?.slice(3) ?? "";
        const key = `${item.g.node}:${src}`;
        if (!defs.some((d) => d.node === item.g.node && d.hostPath === src)) {
          defs.push({ id: `${item.g.node}-${src.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}`, name: src.split("/").filter(Boolean).pop() ?? src, node: item.g.node, hostPath: src });
        }
        mounts.set(key, [...(mounts.get(key) ?? []), { guest: item.g.id, guestName: item.g.name, path: mp }]);
      }
    }
    return defs.map((d) => ({ ...d, mounts: mounts.get(`${d.node}:${d.hostPath}`) ?? [] }));
  }

  async task(id: string, since: number): Promise<TaskDetail> {
    const job = jobs.get(id);
    if (job) {
      return { ...job.detail, lines: job.all.map((t, i) => ({ n: i + 1, t })).filter((l) => l.n > since), next: job.all.length };
    }
    const p = parseUpid(id);
    if (!p) throw notFound("That task doesn't exist.");
    const enc = encodeURIComponent(id);
    const [st, log] = await Promise.all([
      this.client.get<{ status: string; exitstatus?: string; type: string; id?: string; user: string; starttime: number }>(`/nodes/${p.node}/tasks/${enc}/status`),
      this.client.get<{ n: number; t: string }[]>(`/nodes/${p.node}/tasks/${enc}/log`, { start: since, limit: 1000 }),
    ]);
    const lines = (log ?? []).filter((l) => l.n > since);
    const next = lines.length ? lines[lines.length - 1].n : since;
    const running = st.status === "running";
    return {
      id,
      node: p.node,
      type: st.type,
      target: st.id || undefined,
      title: taskTitle(st.type, st.id || undefined),
      user: st.user,
      start: st.starttime,
      status: running ? "running" : st.exitstatus === "OK" || st.exitstatus?.startsWith("WARNINGS") ? "ok" : "error",
      exit: st.exitstatus,
      lines,
      next,
    };
  }

  async network(node?: string): Promise<NetworkView> {
    const n = node ?? (await this.firstNode());
    const list = await this.client.get<
      { iface: string; type: string; active?: number; cidr?: string; address?: string; netmask?: string; gateway?: string; bridge_ports?: string; slaves?: string }[]
    >(`/nodes/${n}/network`);
    const kind = (t: string): NetInterface["kind"] =>
      t === "eth" ? "ethernet" : t === "bridge" || t === "OVSBridge" ? "bridge" : t === "bond" || t === "OVSBond" ? "bond" : t === "vlan" ? "vlan" : "other";
    return {
      node: n,
      wifi: false,
      interfaces: list
        .sort((a, b) => a.iface.localeCompare(b.iface))
        .map((i) => ({
          name: i.iface,
          kind: /^wl/.test(i.iface) ? "wireless" : kind(i.type),
          active: !!i.active,
          address: i.cidr ?? (i.address ? `${i.address}${i.netmask ? `/${i.netmask}` : ""}` : undefined),
          gateway: i.gateway,
          ports: i.bridge_ports ?? i.slaves,
        })),
    };
  }

  private async firstNode() {
    const nodes = await this.client.get<{ node: string; status: string }[]>("/nodes");
    const n = nodes.find((x) => x.status === "online") ?? nodes[0];
    if (!n) throw notFound("This Proxmox host reports no nodes.");
    return n.node;
  }

  async wifiScan(): Promise<WifiNetwork[]> {
    throw unsupported("Proxmox can't scan for Wi-Fi through its API.", "Set up Wi-Fi on the host itself, then it shows here as a network interface.");
  }

  async wifiConnect(): Promise<{ address: string }> {
    throw unsupported("Proxmox can't join Wi-Fi through its API.", "Set up Wi-Fi on the host itself. A cable is still the better choice for a server.");
  }

  async setProfile(profile: Profile): Promise<void> {
    if (!power.isLocalHost(this.conn.host) || !(await power.available()))
      throw unsupported("Quiet and Performance work when the dashboard is installed on the Proxmox node itself.", "Install it on the node with the install line in the README.");
    await power.set(profile);
  }

  /* -------------------------------------------------------------- updates */

  private localNode() {
    return os.hostname().split(".")[0];
  }

  private noUpdatesHere(): UpdatesView {
    return {
      items: [],
      checking: false,
      unavailable: "Updates run when the dashboard is installed on the Proxmox node. To update that copy, paste the install line in the Proxmox shell again.",
    };
  }

  async updates(): Promise<UpdatesView> {
    return this.helperReady() ? appUpdates.view() : this.noUpdatesHere();
  }

  async checkUpdates(): Promise<UpdatesView> {
    return this.helperReady() ? appUpdates.check(this.localNode()) : this.noUpdatesHere();
  }

  async applyUpdates(ids: string[]): Promise<{ task: string }> {
    if (!this.helperReady()) throw unsupported(this.noUpdatesHere().unavailable!);
    const known = appUpdates.view().items;
    const picked = known.filter((i) => ids.includes(i.id));
    if (!picked.length) throw badRequest("Pick at least one thing to update.");
    const node = this.localNode();
    const jobId = `steroids:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const job: Job = {
      all: [],
      detail: { id: jobId, node, type: "update", title: picked.length === 1 ? `Update ${picked[0].name}` : `Update ${picked.length} items`, user: this.conn.tokenId, start: Math.floor(Date.now() / 1000), status: "running", progress: 0, lines: [], next: 0 },
    };
    jobs.set(jobId, job);
    const log = (t: string, p?: number) => {
      job.all.push(t);
      if (p != null) job.detail.progress = p;
    };
    // Apps first, the dashboard last, because updating the dashboard restarts it.
    const order = [...picked.filter((i) => i.kind === "app"), ...picked.filter((i) => i.kind === "dashboard")];
    (async () => {
      const failed: string[] = [];
      for (const [n, item] of order.entries()) {
        log(`${item.name}: ${item.detail}`, n / order.length);
        try {
          if (item.kind === "app") {
            await callHelper({ op: "updateApp", vmid: parseGuestId(item.id)!.vmid }, (l) => log(l), 30 * 60 * 1000);
          } else {
            await callHelper({ op: "selfUpdate" }, (l) => log(l));
          }
          appUpdates.drop(item.id);
        } catch (e) {
          failed.push(item.name);
          log(`  ${(e as Error).message}`);
        }
      }
      job.detail.end = Math.floor(Date.now() / 1000);
      job.detail.progress = 1;
      if (failed.length) {
        job.detail.status = "error";
        job.detail.exit = `Couldn't update ${failed.join(", ")}.`;
        log(`TASK ERROR: ${job.detail.exit}`);
      } else {
        job.detail.status = "ok";
        log("TASK OK");
      }
    })();
    return { task: jobId };
  }

  /* -------------------------------------------------------------- writes */

  /** True when the front door on this node can carry a machine's screen (see deploy/serve.mjs). */
  private embeddedConsole() {
    return process.env.STEROIDS_FRONTDOOR === "1" && power.isLocalHost(this.conn.host);
  }

  async consoleTicket(ref: GuestRef): Promise<ConsoleTicket> {
    if (!this.embeddedConsole())
      throw unsupported("The screen opens inside the dashboard only when it's installed on the Proxmox node.", "Use the Proxmox page for now.");
    type Proxy = { port: number | string; ticket: string };
    const path = `/nodes/${ref.node}/${ref.type}/${ref.vmid}/vncproxy`;
    // With the root helper, sign in as the dashboard's user like Proxmox's own page does: its screen connection
    // doesn't reliably accept API tokens. The front door uses the same sign-in for the connection (via=ticket).
    const signed = this.helperReady();
    let r: Proxy;
    try {
      if (signed) {
        try {
          r = await this.client.postAs<Proxy>(path, { websocket: 1 }, await screenAuth());
        } catch (e) {
          if (!(e instanceof HttpError && e.status === 401)) throw e;
          r = await this.client.postAs<Proxy>(path, { websocket: 1 }, await screenAuth(true));
        }
      } else r = await this.client.post<Proxy>(path, { websocket: 1 });
    } catch (e) {
      console.error(`screen: vncproxy for ${guestId(ref)} failed: ${(e as Error).message}`);
      if (e instanceof HttpError && e.status === 403)
        throw new HttpError(403, "The dashboard isn't allowed to show screens yet.", "Update the dashboard from Settings. The update gives it that permission.");
      throw new HttpError(409, "Couldn't open the screen. Is the machine turned on?", "Start it, then try again.");
    }
    const q = new URLSearchParams({ port: String(r.port), vncticket: r.ticket, via: signed ? "ticket" : "token" });
    return { wsPath: `/console-ws/${ref.node}/${ref.type}/${ref.vmid}?${q}`, password: r.ticket };
  }

  async guestAction(ref: GuestRef, action: GuestAction): Promise<{ task: string }> {
    const path = `/nodes/${ref.node}/${ref.type}/${ref.vmid}/status/${action}`;
    // A shutdown in progress holds the machine's lock, so a force stop calls it off (Proxmox 8.2 and later).
    // Proxmox refuses that for machines under HA, so those get a plain stop.
    if (action === "stop" && versionAtLeast(await this.pveVersion(), 8, 2)) {
      try {
        return { task: await this.client.post<string>(path, { "overrule-shutdown": 1 }) };
      } catch (e) {
        if (!/overrule|\bHA\b|ha-manager/i.test(e instanceof Error ? e.message : String(e))) throw e;
      }
    }
    return { task: await this.client.post<string>(path) };
  }

  async setResources(ref: GuestRef, cores: number, memoryMB: number): Promise<{ needsRestart: boolean }> {
    if (!Number.isInteger(cores) || cores < 1 || cores > 512) throw badRequest("Pick a whole number of cores.");
    if (!Number.isInteger(memoryMB) || memoryMB < 128) throw badRequest("Give it at least 128 MB of memory.");
    const path = `/nodes/${ref.node}/${ref.type}/${ref.vmid}/config`;
    if (ref.type === "qemu") {
      const before = await this.client.get<{ memory?: number | string }>(path);
      const upid = await this.client.post<string | null>(path, { cores, memory: memoryMB });
      if (upid) await this.client.waitTask(upid);
      const st = await this.client.get<{ status: string }>(`/nodes/${ref.node}/qemu/${ref.vmid}/status/current`);
      return { needsRestart: st.status === "running" && Number(before.memory) !== memoryMB };
    }
    await this.client.put(path, { cores, memory: memoryMB });
    return { needsRestart: false };
  }

  async setLauncher(ref: GuestRef, url: string | null): Promise<void> {
    if (url && !/^https?:\/\/[^\s]+$/i.test(url)) throw badRequest("Use a full address that starts with http:// or https://.");
    const id = guestId(ref);
    await saveConfig((c) => {
      if (url) c.launchers[id] = url;
      else delete c.launchers[id];
    });
  }

  async backups(ref: GuestRef): Promise<BackupsView> {
    const ov = await this.overview();
    const pools = ov.pools.filter((p) => p.node === ref.node && p.active && p.content.includes("backup"));
    const lists = await Promise.all(
      pools.map((p) =>
        this.client
          .get<{ volid: string; ctime?: number; size?: number; notes?: string; protected?: number | boolean }[]>(`/nodes/${ref.node}/storage/${encodeURIComponent(p.name)}/content`, {
            content: "backup",
            vmid: ref.vmid,
          })
          .then((items) =>
            items.map((b): Backup => ({ volid: b.volid, storage: p.name, time: b.ctime ?? 0, size: b.size ?? 0, notes: b.notes || undefined, protected: !!b.protected })),
          )
          .catch((): Backup[] => []),
      ),
    );
    // Reading jobs needs Sys.Audit on /; without it the section just offers the switch.
    const jobs = await this.client.get<BackupJob[]>("/cluster/backup").catch((): BackupJob[] => []);
    return {
      backups: lists.flat().sort((a, b) => b.time - a.time),
      targets: pools.map((p) => ({ id: p.name, name: p.name, free: p.total - p.used, atRisk: p.atRisk })).sort((a, b) => b.free - a.free),
      nightly: nightlyFor(jobs, ref.node, ref.vmid),
    };
  }

  /** One change to the nightly job at a time: each change reads the job's machine list and writes it back. */
  private nightlyChain: Promise<unknown> = Promise.resolve();

  setNightly(ref: GuestRef, on: boolean, storage: string): Promise<Nightly> {
    const run = this.nightlyChain.then(() => this.changeNightly(ref, on, storage));
    this.nightlyChain = run.catch(() => {});
    return run;
  }

  private async changeNightly(ref: GuestRef, on: boolean, storage: string): Promise<Nightly> {
    const jobs = await this.client.get<BackupJob[]>("/cluster/backup");
    const now = nightlyFor(jobs, ref.node, ref.vmid);
    if (now.on && !now.ours)
      throw badRequest("A backup job made in Proxmox already includes this machine.", "Change it in Proxmox under Datacenter, then Backup.");
    if (now.on === on) return now;
    const mine = jobs.find((j) => j.id === NIGHTLY_ID);
    const list = nextVmids(mine, ref.vmid, on);
    if (on) {
      // The job keeps one storage for every machine, so a machine joins only where that storage takes backups.
      const where = mine?.storage ?? storage;
      const { targets } = await this.backups(ref);
      if (!targets.some((t) => t.name === where))
        throw badRequest(`Nightly backups go to ${where}, which ${ref.node} can't use for backups.`, "Back this one up with Back up now instead.");
    }
    if (!mine) {
      await this.client.post("/cluster/backup", {
        id: NIGHTLY_ID,
        schedule: NIGHTLY_AT,
        storage,
        vmid: list.join(","),
        mode: "snapshot",
        compress: "zstd",
        enabled: 1,
        "prune-backups": `keep-last=${NIGHTLY_KEEP}`,
        "notes-template": "{{guestname}}, nightly",
        comment: "Made by the Homelab dashboard",
      });
      // enabled: someone may have paused the job in Proxmox; switching a machine on means it should run.
    } else if (list.length) await this.client.put(`/cluster/backup/${NIGHTLY_ID}`, { vmid: list.join(","), ...(on ? { enabled: 1 } : {}) });
    else await this.client.del(`/cluster/backup/${NIGHTLY_ID}`);
    this.cache.delete("backupjobs");
    return nightlyFor(await this.client.get<BackupJob[]>("/cluster/backup"), ref.node, ref.vmid);
  }

  async backupNow(ref: GuestRef, storage: string): Promise<{ task: string }> {
    const { targets } = await this.backups(ref);
    if (!targets.some((t) => t.name === storage)) throw badRequest(`${storage} can't hold backups on ${ref.node}. Pick another place.`);
    // Snapshot mode keeps the machine running while it's copied; zstd is fast and small.
    try {
      const upid = await this.client.post<string>(`/nodes/${ref.node}/vzdump`, {
        vmid: ref.vmid,
        storage,
        mode: "snapshot",
        compress: "zstd",
        "notes-template": "{{guestname}}, from the dashboard",
      });
      return { task: upid };
    } catch (e) {
      // Dashboards installed before backups existed lack VM.Backup until the installer runs again.
      if (e instanceof HttpError && e.status === 403 && e.message.includes("VM.Backup"))
        throw new HttpError(403, "The dashboard isn't allowed to make backups yet.", "Press Update on the home screen (or run the installer again); it adds that permission.");
      throw e;
    }
  }

  /**
   * Every backup on every node's backup storage, once each (shared storage shows up on several nodes). Cached briefly:
   * listing is slow on big backup stores.
   */
  private allBackups(): Promise<(Backup & { node: string; vmid: number; type: "qemu" | "lxc" })[]> {
    return this.cached("allbackups", 30_000, async () => {
      const ov = await this.overview();
      const pools = ov.pools.filter((p) => p.active && p.content.includes("backup"));
      type Raw = { volid: string; ctime?: number; size?: number; notes?: string; protected?: number | boolean; vmid?: number | string; subtype?: string };
      const lists = await Promise.all(
        pools.map((p) =>
          this.client
            .get<Raw[]>(`/nodes/${p.node}/storage/${encodeURIComponent(p.name)}/content`, { content: "backup" })
            .then((items) => items.map((b) => ({ b, p })))
            .catch(() => []),
        ),
      );
      const seen = new Set<string>();
      const out: (Backup & { node: string; vmid: number; type: "qemu" | "lxc" })[] = [];
      for (const { b, p } of lists.flat()) {
        if (seen.has(b.volid)) continue;
        seen.add(b.volid);
        const m = /vzdump-(lxc|qemu)-(\d+)-/.exec(b.volid) ?? /\/(ct|vm)\/(\d+)\//.exec(b.volid);
        const vmid = Number(b.vmid ?? m?.[2]);
        const kind = b.subtype ?? m?.[1];
        if (!Number.isInteger(vmid) || !kind) continue;
        out.push({
          volid: b.volid,
          storage: p.name,
          node: p.node,
          vmid,
          type: kind === "qemu" || kind === "vm" ? "qemu" : "lxc",
          time: b.ctime ?? 0,
          size: b.size ?? 0,
          notes: b.notes || undefined,
          protected: !!b.protected,
        });
      }
      return out.sort((a, b) => b.time - a.time);
    });
  }

  /**
   * The next free ID that no backup uses. Proxmox hands out the lowest free one, which can be a removed machine's; the
   * new machine would then list (and could restore) the old one's backups.
   */
  private async freeId(): Promise<number> {
    const used = new Set((await this.allBackups()).map((b) => b.vmid));
    const first = Number(await this.client.get<string | number>("/cluster/nextid"));
    // nextid with a vmid answers only when that ID is free.
    const free = (id: number) => this.client.get("/cluster/nextid", { vmid: id }).then(() => true, () => false);
    for (let id = first; id < first + 1000; id++) if (!used.has(id) && (id === first || (await free(id)))) return id;
    throw conflict("Couldn't find a free ID.", "Type one in under Advanced.");
  }

  async removedMachines(): Promise<RemovedMachine[]> {
    const [all, res] = await Promise.all([this.allBackups(), this.client.get<RawResource[]>("/cluster/resources", { type: "vm" })]);
    // Every machine and template that exists, not just the ones the overview shows.
    const live = new Set(res.map((r) => Number(r.vmid)));
    const by = new Map<number, RemovedMachine>();
    for (const b of all) {
      if (live.has(b.vmid)) continue;
      const m = by.get(b.vmid) ?? { vmid: b.vmid, node: b.node, type: b.type, name: "", backups: [] };
      m.backups.push({ volid: b.volid, storage: b.storage, time: b.time, size: b.size, notes: b.notes, protected: b.protected });
      m.name ||= nameFromNotes(b.notes) ?? "";
      by.set(b.vmid, m);
    }
    return [...by.values()].map((m) => ({ ...m, name: m.name || `Machine ${m.vmid}` })).sort((a, b) => b.backups[0].time - a.backups[0].time);
  }

  async bringBack(volid: string): Promise<{ task: string; guest: string }> {
    const c = this.client;
    this.cache.delete("allbackups");
    const m = (await this.removedMachines()).find((x) => x.backups.some((b) => b.volid === volid));
    if (!m) throw notFound("That backup is gone, or its machine is back already.");
    const b = m.backups.find((x) => x.volid === volid)!;
    // The machine's settings as the backup saved them: its name, where its disk was, and any shared folders.
    const cfg = parseBackupConfig(await c.get<string>(`/nodes/${m.node}/vzdump/extractconfig`, { volume: volid }).catch(() => ""));
    const name = cfg.hostname || cfg.name || m.name;
    const ref = { node: m.node, type: m.type, vmid: m.vmid };
    const gid = guestId(ref);
    if (restoring.has(gid)) throw conflict(`${name} is already coming back.`);
    let storage: string | undefined;
    if (m.type === "lxc") {
      // Back where it was, or else the app storage with the most room on that node.
      const ov = await this.overview();
      const pools = ov.pools.filter((p) => p.node === m.node && p.active && p.content.includes("rootdir"));
      const orig = (cfg.rootfs ?? "").split(":")[0];
      storage = pools.find((p) => p.name === orig)?.name ?? [...pools].sort((x, y) => y.total - y.used - (x.total - x.used))[0]?.name;
      if (!storage) throw badRequest(`${m.node} has no storage that can hold apps.`);
    }
    const folders = m.type === "lxc" ? hostFolders(cfg) : [];
    const helper = m.type === "lxc" && this.helperReady(m.node);
    if (folders.length && !helper)
      throw badRequest(`${name} had a shared folder, which only Proxmox's root account can put back.`, "Bring it back in the Proxmox page, signed in as root.");
    restoring.add(gid);

    const jobId = `steroids:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const job: Job = {
      all: [],
      detail: { id: jobId, node: m.node, type: "restore", target: gid, title: `Bring back ${name}`, user: this.conn.tokenId, start: Math.floor(Date.now() / 1000), status: "running", progress: 0, lines: [], next: 0 },
    };
    jobs.set(jobId, job);
    const log = (t: string, p?: number) => {
      job.all.push(t);
      if (p != null) job.detail.progress = p;
    };
    const step = async (upid: string, what: string, timeoutMs?: number) => {
      const exit = await c.waitTask(upid, (l) => log(`  ${l}`), timeoutMs);
      if (exit !== "OK") throw new Error(`${what} failed: ${exit}`);
    };
    (async () => {
      try {
        log(`Bringing back ${name} from the copy of ${new Date(b.time * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}`, 0.1);
        let done = false;
        if (helper) {
          // The helper does it for apps the dashboard made and removed (and knows them again afterwards).
          await callHelper({ op: "bringBack", vmid: m.vmid, volid, storage }, (l) => log(`  ${l}`), 60 * 60 * 1000).then(
            () => (done = true),
            (e: Error) => {
              const old = /Unknown request/.test(e.message);
              if (!folders.length && (old || /removed by the dashboard/.test(e.message))) return; // the API can do this one
              throw old ? new Error("This node's dashboard is older than Bring back. Press Update, then try again.") : e;
            },
          );
        }
        if (!done) {
          const body = m.type === "lxc" ? { vmid: m.vmid, ostemplate: volid, restore: 1, storage } : { vmid: m.vmid, archive: volid };
          await step(await c.post<string>(`/nodes/${m.node}/${m.type}`, body), "Bringing it back", 60 * 60 * 1000);
        }
        if (cfg.template !== "1") {
          log(`Starting ${name}`, 0.9);
          await step(await c.post<string>(`/nodes/${m.node}/${m.type}/${m.vmid}/status/start`), "Starting it");
        }
        job.detail.status = "ok";
        log("TASK OK", 1);
      } catch (e) {
        job.detail.status = "error";
        job.detail.exit = (e as Error).message;
        log(`TASK ERROR: ${job.detail.exit}`);
      } finally {
        restoring.delete(gid);
        this.cache.delete("allbackups");
        job.detail.end = Math.floor(Date.now() / 1000);
        job.detail.progress = 1;
      }
    })();
    return { task: jobId, guest: gid };
  }

  async restoreBackup(ref: GuestRef, volid: string): Promise<{ task: string }> {
    const c = this.client;
    // Only a backup this machine's own list shows: never an arbitrary volume, never another machine's copy.
    const { backups } = await this.backups(ref);
    const b = backups.find((x) => x.volid === volid);
    if (!b) throw notFound("That backup is gone. Reopen the machine to see the current list.");
    const base = `/nodes/${ref.node}/${ref.type}/${ref.vmid}`;
    const [cfg, st] = await Promise.all([c.get<Record<string, unknown>>(`${base}/config`), c.get<{ status: string; name?: string }>(`${base}/status/current`)]);
    const name = (cfg.hostname ?? cfg.name ?? st.name ?? `machine ${ref.vmid}`) as string;
    if (cfg.template) throw badRequest(`${name} is a template. Templates aren't restored.`);
    if (cfg.lock) throw conflict(`${name} is busy (${cfg.lock}). Try again once that's done.`);
    if (cfg.protection) throw badRequest(`${name} is protected in Proxmox, which blocks a restore.`, "Turn off Protection under its Options in Proxmox, then try again.");
    const lost = restoreBlocker(ref.type, cfg);
    if (lost) throw badRequest(`${name} has ${lost}. Restoring would erase it.`, "Restore it in the Proxmox page, where you can see each disk.");
    // A shared folder is a host path; only root may put one back, so the dashboard's helper does that restore.
    const viaHelper = ref.type === "lxc" && hostFolders(cfg).length > 0;
    if (viaHelper && !this.helperReady(ref.node))
      throw badRequest(`${name} has a shared folder, which only Proxmox's root account can put back.`, "Restore it in the Proxmox page, signed in as root.");
    const wasRunning = st.status === "running";
    const gid = guestId(ref);
    if (restoring.has(gid)) throw conflict(`${name} is already being restored.`);
    restoring.add(gid);

    const jobId = `steroids:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const job: Job = {
      all: [],
      detail: { id: jobId, node: ref.node, type: "restore", target: gid, title: `Restore ${name}`, user: this.conn.tokenId, start: Math.floor(Date.now() / 1000), status: "running", progress: 0, lines: [], next: 0 },
    };
    jobs.set(jobId, job);
    const log = (t: string, p?: number) => {
      job.all.push(t);
      if (p != null) job.detail.progress = p;
    };
    const step = async (upid: string, what: string, timeoutMs?: number) => {
      const exit = await c.waitTask(upid, (l) => log(`  ${l}`), timeoutMs);
      if (exit !== "OK") throw new Error(`${what} failed: ${exit}`);
    };
    let down = false;
    (async () => {
      try {
        if (wasRunning) {
          log(`Shutting down ${name}`, 0.05);
          await step(await c.post<string>(`${base}/status/shutdown`, { timeout: 60, forceStop: 1 }), "Shutting it down", 3 * 60 * 1000);
          down = true;
        }
        log(`Putting back the copy from ${new Date(b.time * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}`, 0.15);
        if (viaHelper)
          await callHelper({ op: "restore", vmid: ref.vmid, volid }, (l) => log(`  ${l}`), 60 * 60 * 1000).catch((e: Error) => {
            // A helper from before restores existed; it's still stopped, so say how to get it going.
            throw /Unknown request/.test(e.message) ? new Error(`This node's dashboard is older than restoring. Press Update, then try again. ${name} is stopped; start it from its details.`) : e;
          });
        else {
          // A container restore puts its disks on `storage` (default "local"), so keep it where it lives now.
          // A VM restore without storage keeps each disk where the backup says.
          const body =
            ref.type === "lxc"
              ? { vmid: ref.vmid, ostemplate: volid, restore: 1, force: 1, storage: String(cfg.rootfs ?? "").split(":")[0] || undefined }
              : { vmid: ref.vmid, archive: volid, force: 1 };
          await step(await c.post<string>(`/nodes/${ref.node}/${ref.type}`, body), "The restore", 60 * 60 * 1000);
        }
        if (wasRunning) {
          log(`Starting ${name} again`, 0.9);
          await step(await c.post<string>(`${base}/status/start`), "Starting it");
          down = false;
        }
        job.detail.status = "ok";
        log("TASK OK", 1);
      } catch (e) {
        job.detail.status = "error";
        const msg = (e as Error).message;
        // Say plainly when the machine was left off, unless the message already does.
        job.detail.exit = down && !/is stopped/.test(msg) ? `${msg} ${name} is stopped; start it from its details.` : msg;
        log(`TASK ERROR: ${job.detail.exit}`);
      } finally {
        restoring.delete(gid);
        job.detail.end = Math.floor(Date.now() / 1000);
        job.detail.progress = 1;
        this.cache.delete("ctcfg");
      }
    })();
    return { task: jobId };
  }

  async uninstall(ref: GuestRef): Promise<void> {
    const c = this.client;
    const base = `/nodes/${ref.node}/${ref.type}/${ref.vmid}`;
    const cfg = await c.get<{ tags?: string }>(`${base}/config`);
    if (!(cfg.tags ?? "").split(/[;, ]+/).includes("steroids")) {
      throw badRequest("Only apps installed from the app store can be uninstalled here.", "Remove other machines from the Proxmox page.");
    }
    const st = await c.get<{ status: string }>(`${base}/status/current`);
    if (st.status === "running") {
      const exit = await c.waitTask(await c.post<string>(`${base}/status/stop`), undefined, 2 * 60 * 1000);
      if (exit !== "OK") throw new HttpError(502, `Stopping it failed: ${exit}`);
    }
    // Bind-mounted shared folders aren't Proxmox volumes, so purge leaves their files alone.
    const exit = await c.waitTask(await c.del<string>(base, { purge: 1, "destroy-unreferenced-disks": 1 }), undefined, 5 * 60 * 1000);
    if (exit !== "OK") throw new HttpError(502, `Deleting it failed: ${exit}`);
    const id = guestId(ref);
    this.ipCache.delete(id);
    this.cache.delete("allbackups");
    if (this.helperReady()) await callHelper({ op: "forget", vmid: ref.vmid }).catch(() => {});
    await saveConfig((cf) => {
      delete cf.launchers[id];
    });
  }

  async createShare(name: string, pool: string, node: string): Promise<Share> {
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) throw badRequest("Use lowercase letters, numbers, dashes and underscores, up to 32 characters.");
    const cfg = await loadConfig();
    if (cfg.shares.some((s) => s.node === node && s.name === name)) throw conflict(`There's already a shared folder called ${name}.`);
    const storages = await this.client.get<{ storage: string; type: string; path?: string; pool?: string }[]>("/storage");
    const st = storages.find((s) => s.storage === pool);
    if (!st) throw badRequest(`There's no storage called ${pool}.`);
    const base = st.type === "zfspool" ? `/${st.pool ?? pool}` : st.path ? `${st.path}/shares` : null;
    if (!base) throw badRequest(`${pool} is block storage (${st.type}), so it can't hold a shared folder. Pick a ZFS pool or a directory storage.`);
    if (this.helperReady(node)) {
      // The helper makes the folder and hands it to the containers, so there's nothing to paste.
      const r = await callHelper<{ hostPath: string }>({ op: "makeShare", name, storage: pool });
      const made: ShareDef = { id: `${node}-${name}`, name, node, hostPath: r.hostPath, pool };
      await saveConfig((c) => c.shares.push(made));
      return { ...made, mounts: [] };
    }
    const hostPath = `${base}/${name}`;
    const def: ShareDef = { id: `${node}-${name}`, name, node, hostPath, pool };
    await saveConfig((c) => c.shares.push(def));
    const setup =
      st.type === "zfspool"
        ? `zfs create ${st.pool ?? pool}/${name} && chown 100000:100000 ${hostPath}`
        : `mkdir -p ${hostPath} && chown 100000:100000 ${hostPath}`;
    return { ...def, mounts: [], setup };
  }

  async attachShare(shareId: string, ref: GuestRef, path: string): Promise<{ needsRestart: boolean }> {
    if (ref.type !== "lxc") throw badRequest("Shared folders attach to containers. For a virtual machine, share the folder over the network with Samba instead.");
    if (!/^\/[A-Za-z0-9._/-]*$/.test(path) || path.includes("..")) throw badRequest("Use an absolute path inside the app, such as /media.");
    const ov = await this.overview();
    const share = (await this.shares(ov.guests)).find((s) => s.id === shareId);
    if (!share) throw notFound("That shared folder no longer exists.");
    if (share.node !== ref.node) throw badRequest(`${share.name} lives on ${share.node}. Pick an app on the same machine.`);
    if (this.helperReady(ref.node)) {
      await callHelper({ op: "attachShare", vmid: ref.vmid, name: share.name, path });
    } else {
      const cfgPath = `/nodes/${ref.node}/lxc/${ref.vmid}/config`;
      const c = await this.client.get<Record<string, unknown>>(cfgPath);
      let i = 0;
      while (c[`mp${i}`] !== undefined) i++;
      await this.client.put(cfgPath, { [`mp${i}`]: `${share.hostPath},mp=${path}` });
    }
    this.cache.delete("ctcfg");
    const g = ov.guests.find((x) => x.id === guestId(ref));
    return { needsRestart: g?.status === "running" };
  }

  async installOptions(appId: string): Promise<InstallOptions> {
    const app = CATALOG_BY_ID[appId] ?? (await findStoreApp(appId));
    if (!app) throw notFound("That app isn't in the catalog.");
    const content = app.kind === "vm-iso" ? "images" : "rootdir";
    const [resources, nextId, version] = await Promise.all([
      this.client.get<RawResource[]>("/cluster/resources"),
      this.freeId(),
      this.pveVersion(),
    ]);
    const nodes = resources.filter((r) => r.type === "node" && r.status === "online");
    const perNode = await Promise.all(
      nodes.map(async (n) => {
        const [st, bridges, isoStores] = await Promise.all([
          this.client.get<{ storage: string; total?: number; avail?: number; active?: number; enabled?: number }[]>(`/nodes/${n.node}/storage`, { content, enabled: 1 }),
          this.client.get<{ iface: string }[]>(`/nodes/${n.node}/network`, { type: "any_bridge" }).catch(() => []),
          app.kind === "vm-iso" ? this.client.get<{ storage: string }[]>(`/nodes/${n.node}/storage`, { content: "iso", enabled: 1 }).catch(() => []) : Promise.resolve([]),
        ]);
        const isos = (
          await Promise.all(
            isoStores.map((s) =>
              this.client.get<{ volid: string }[]>(`/nodes/${n.node}/storage/${s.storage}/content`, { content: "iso" }).catch(() => [] as { volid: string }[]),
            ),
          )
        )
          .flat()
          .map((v) => ({ volid: v.volid, name: v.volid.split("/").pop() ?? v.volid, node: n.node! }));
        return { node: n, storages: st.filter((s) => s.active !== 0), bridges: bridges.map((b) => b.iface), isos };
      }),
    );
    const ov = await this.overview();
    return {
      nodes: nodes.map((n) => ({ name: n.node!, cores: n.maxcpu ?? 1, memFree: (n.maxmem ?? 0) - (n.mem ?? 0), memTotal: n.maxmem ?? 0 })),
      storages: perNode.flatMap((p) =>
        p.storages.map((s) => ({
          id: `${p.node.node}/${s.storage}`,
          node: p.node.node!,
          name: s.storage,
          free: s.avail ?? 0,
          total: s.total ?? 0,
          atRisk: ov.pools.find((x) => x.id === `${p.node.node}/${s.storage}`)?.atRisk,
        })),
      ),
      bridges: [...new Set(perNode.flatMap((p) => p.bridges))].sort(),
      nextId: Number(nextId),
      oci: versionAtLeast(version, 9, 1),
      shares: await this.shares(ov.guests),
      isos: perNode.flatMap((p) => p.isos),
      latestIso: app.isoLatest ? ((await latestIso(app.isoLatest)) ?? undefined) : undefined,
    };
  }

  async install(req: InstallRequest): Promise<{ task: string; guest: string }> {
    const app = CATALOG_BY_ID[req.app] ?? (await findStoreApp(req.app));
    if (!app) throw notFound("That app isn't in the catalog.");
    if (app.source === "casaos" && !this.helperReady())
      throw unsupported("Apps from the CasaOS store install only when the dashboard runs on the Proxmox node.", "Pick one of the built-in apps instead.");
    const name = (req.name ?? "").trim();
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u.test(name)) throw badRequest("Names start with a letter or number and can be up to 40 characters.");
    if (!Number.isInteger(req.cores) || req.cores < 1) throw badRequest("Pick at least one core.");
    if (!Number.isInteger(req.memoryMB) || req.memoryMB < 128) throw badRequest("Give it at least 128 MB of memory.");
    if (!Number.isInteger(req.diskGB) || req.diskGB < 1) throw badRequest("Give it at least 1 GB of disk.");
    if (req.ip && !/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(req.ip)) throw badRequest("Write the address with its prefix, such as 192.168.1.60/24.");
    if (app.kind === "vm-iso" && !req.iso && !req.isoUrl) throw badRequest(`Pick an installer ISO, or paste the download link from ${app.isoPage}.`);
    if (req.isoUrl && !/^https:\/\/\S+\.iso(\?\S*)?$/i.test(req.isoUrl)) throw badRequest("Paste a direct https link that ends in .iso.");
    if (req.dataDiskGB !== undefined && (!Number.isInteger(req.dataDiskGB) || req.dataDiskGB < 1 || req.dataDiskGB > 65536)) throw badRequest("Give the disk for files at least 1 GB.");

    const vmid = req.vmid ?? (await this.freeId());
    try {
      await this.client.get("/cluster/nextid", { vmid });
    } catch {
      throw conflict(`ID ${vmid} is taken. Leave it empty to use the next free one.`);
    }
    if (req.vmid && (await this.allBackups()).some((b) => b.vmid === vmid))
      throw conflict(`ID ${vmid} still has backups of a removed machine. Leave it empty to use the next free one.`);
    const type = app.kind === "vm-iso" ? "qemu" : "lxc";
    const gid = guestId({ node: req.node, type, vmid });
    const jobId = `steroids:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const job: Job = {
      all: [],
      detail: {
        id: jobId,
        node: req.node,
        type: type === "qemu" ? "qmcreate" : "vzcreate",
        target: gid,
        title: `Install ${app.name}`,
        user: this.conn.tokenId,
        start: Math.floor(Date.now() / 1000),
        status: "running",
        progress: 0,
        lines: [],
        next: 0,
      },
    };
    jobs.set(jobId, job);
    const log = (t: string, progress?: number) => {
      job.all.push(t);
      if (progress != null) job.detail.progress = progress;
    };
    this.runInstall(app, req, vmid, gid, log)
      .then((result) => {
        job.detail.status = "ok";
        job.detail.progress = 1;
        job.detail.end = Math.floor(Date.now() / 1000);
        job.detail.result = result;
        log("TASK OK");
      })
      .catch((e: unknown) => {
        const msg = e instanceof HttpError ? `${e.message}${e.hint ? ` ${e.hint}` : ""}` : (e as Error).message;
        job.detail.status = "error";
        job.detail.exit = msg;
        job.detail.end = Math.floor(Date.now() / 1000);
        log(`TASK ERROR: ${msg}`);
      });
    return { task: jobId, guest: gid };
  }

  /** The newest amd64 Debian container template, downloaded if the node doesn't have it yet. */
  private async debianTemplate(node: string, log: (t: string, p?: number) => void): Promise<string> {
    const c = this.client;
    const tmplStores = await c.get<{ storage: string }[]>(`/nodes/${node}/storage`, { content: "vztmpl", enabled: 1 });
    const tmplStore = tmplStores.find((s) => s.storage === "local")?.storage ?? tmplStores[0]?.storage;
    if (!tmplStore) throw badRequest(`${node} has no storage that can hold container templates. Enable “Container template” on the local storage.`);
    const apl = await c.get<{ template: string; package?: string; os?: string }[]>(`/nodes/${node}/aplinfo`);
    const debian = apl
      // Proxmox lists arm64 templates too; a PC-style CPU needs amd64.
      .filter((a) => /^debian-1[2-9]-standard_.*_amd64\./.test(a.template))
      .sort((a, b) => b.template.localeCompare(a.template, undefined, { numeric: true }))[0];
    if (!debian) throw new HttpError(502, "Couldn't find a Debian template in the Proxmox template list. Run “pveam update” on the host.");
    const have = await c.get<{ volid: string }[]>(`/nodes/${node}/storage/${tmplStore}/content`, { content: "vztmpl" });
    const ostemplate = `${tmplStore}:vztmpl/${debian.template}`;
    if (!have.some((v) => v.volid === ostemplate)) {
      log(`Downloading ${debian.template}`, 0.05);
      const upid = await c.post<string>(`/nodes/${node}/aplinfo`, { storage: tmplStore, template: debian.template });
      const exit = await c.waitTask(upid, (t) => log(`  ${t}`, 0.35));
      if (exit !== "OK") throw new HttpError(502, `Downloading the Debian template failed: ${exit}`);
    } else log(`Using ${debian.template}`, 0.3);
    return ostemplate;
  }

  /**
   * Have the helper make its Docker-ready base before anyone installs an app, so the first install is as quick as
   * the rest. Runs in the background at most twice a day; the helper does nothing when the base is current.
   */
  private warmBase() {
    const g = globalThis as unknown as { __steroidsBaseAt?: number };
    if (Date.now() - (g.__steroidsBaseAt ?? 0) < 12 * 60 * 60 * 1000) return;
    g.__steroidsBaseAt = Date.now();
    const node = this.localNode();
    (async () => {
      const [stores, bridges] = await Promise.all([
        this.client.get<{ storage: string; active?: number; avail?: number }[]>(`/nodes/${node}/storage`, { content: "rootdir", enabled: 1 }),
        this.client.get<{ iface: string }[]>(`/nodes/${node}/network`, { type: "any_bridge" }).catch(() => []),
      ]);
      const live = stores.filter((s) => s.active !== 0);
      // The storage Proxmox offers first for containers, else the roomiest.
      const storage = (live.find((s) => s.storage === "local-lvm") ?? live.find((s) => s.storage === "local-zfs") ?? [...live].sort((a, b) => (b.avail ?? 0) - (a.avail ?? 0))[0])?.storage;
      const bridge = bridges.find((b) => b.iface === "vmbr0")?.iface ?? bridges[0]?.iface;
      if (!storage || !bridge) return;
      const ostemplate = await this.debianTemplate(node, () => {});
      await callHelper({ op: "prepareBase", ostemplate, storage, bridge }, undefined, 30 * 60 * 1000);
    })().catch((e) => console.error(`[base] couldn't prepare the Docker-ready base: ${(e as Error).message}`));
  }

  private async runInstall(app: CatalogApp, req: InstallRequest, vmid: number, gid: string, log: (t: string, p?: number) => void): Promise<TaskDetail["result"]> {
    const c = this.client;
    const node = req.node;
    const hostname = hostnameFrom(req.name);
    const bridge = req.bridge || "vmbr0";
    const ipPart = req.ip ? `ip=${req.ip}${req.gateway ? `,gw=${req.gateway}` : ""}` : "ip=dhcp";
    const tags = `steroids;app-${app.id}`;
    const description = `Installed by ${BRAND.name}: ${app.name}. ${app.website}`;
    const sub = (p: number) => (t: string) => log(`  ${t}`, p);

    if (app.kind === "vm-iso") {
      let iso = req.iso;
      if (!iso && req.isoUrl) {
        const stores = await c.get<{ storage: string }[]>(`/nodes/${node}/storage`, { content: "iso", enabled: 1 });
        const store = stores.find((s) => s.storage === "local")?.storage ?? stores[0]?.storage;
        if (!store) throw badRequest(`${node} has no storage that can hold ISO images.`);
        const filename = decodeURIComponent(new URL(req.isoUrl).pathname.split("/").pop() || `${app.id}.iso`);
        iso = `${store}:iso/${filename}`;
        // Proxmox refuses to download over a file that's already there, and there's no need to.
        const have = await c.get<{ volid: string }[]>(`/nodes/${node}/storage/${store}/content`, { content: "iso" }).catch(() => []);
        if (have.some((v) => v.volid === iso)) log(`Using ${filename}, already on ${store}`, 0.3);
        else {
          log(`Downloading ${filename} to ${store}. Installers are large, so this can take a few minutes.`, 0.05);
          const upid = await c.post<string>(`/nodes/${node}/storage/${store}/download-url`, { content: "iso", filename, url: req.isoUrl });
          const exit = await c.waitTask(upid, sub(0.3));
          if (exit !== "OK") throw new HttpError(502, `Downloading the installer failed: ${exit}`);
        }
      }
      log(`Creating virtual machine ${vmid} on ${req.storage}`, 0.4);
      const upid = await c.post<string>(`/nodes/${node}/qemu`, {
        vmid,
        name: hostname,
        cores: req.cores,
        memory: req.memoryMB,
        cpu: "host",
        ...vmHardware(app, req.storage, req.diskGB, req.dataDiskGB, bridge),
        ide2: `${iso},media=cdrom`,
        agent: 1,
        onboot: req.onboot ? 1 : 0,
        tags,
        description,
      });
      const exit = await c.waitTask(upid, sub(0.6));
      if (exit !== "OK") throw new HttpError(502, `Creating the virtual machine failed: ${exit}`);
      log(`Starting ${req.name}`, 0.7);
      const s = await c.post<string>(`/nodes/${node}/qemu/${vmid}/status/start`);
      await c.waitTask(s, sub(0.9));
      const consoleUrl = `${c.origin.origin}/?console=kvm&novnc=1&vmid=${vmid}&vmname=${encodeURIComponent(hostname)}&node=${node}&resize=off`;
      log(`${req.name} is booting its installer. Open its screen to finish setup.`, 1);
      if (app.vm) log(`Windows asks you to press a key to start from the installer. If you missed it, click Send Ctrl+Alt+Del on its screen and press a key when asked.`);
      return { guest: gid, consoleUrl };
    }

    // Containers: always a plain Debian container, with Docker inside running the app (see dockerSetup).
    // Proxmox's own OCI app containers are still a preview and many images stop right after starting there.
    const ostemplate = await this.debianTemplate(node, log);

    const share = req.share ? (await this.shares((await this.overview()).guests)).find((s) => s.id === req.share!.id) : undefined;

    // On the node, the root helper does the root-only parts, so the install finishes with no pasted command.
    if (this.helperReady(node)) {
      log(`Creating container ${vmid} on ${req.storage} (${req.diskGB} GB)`, 0.45);
      let p = 0.45;
      await callHelper(
        {
          op: "install",
          appId: app.id,
          storeKey: app.storeKey,
          vmid,
          hostname,
          ostemplate,
          storage: req.storage,
          diskGB: req.diskGB,
          cores: req.cores,
          memoryMB: req.memoryMB,
          onboot: !!req.onboot,
          bridge,
          ip: req.ip || undefined,
          gateway: req.gateway || undefined,
          webPort: req.webPort,
          share: share ? { name: share.name, path: req.share!.path } : undefined,
          password: req.password || undefined,
        },
        (l) => log(l, (p = Math.min(0.85, p + 0.004))),
      );
      const ipNow = await this.waitForIp(node, vmid, gid, log);
      const readyUrl = appUrl(app, ipNow, req.webPort);
      if (readyUrl) {
        await this.setLauncher(parseGuestId(gid)!, readyUrl);
        // Docker starts the app in the background; wait until it actually answers before saying it's ready.
        log(`Waiting for ${app.name} to answer`, 0.94);
        if (!(await waitForHttp(readyUrl, 4 * 60 * 1000))) {
          log(`${app.name} hasn't answered yet. It may still be starting; try opening it in a minute, or check its Logs.`, 1);
          return { guest: gid, url: readyUrl };
        }
      }
      const who = app.password?.user ? ` Sign in as ${app.password.user}${req.password ? " with the password you chose" : ""}.` : "";
      log(readyUrl ? `Ready at ${readyUrl}.${who}` : `${app.name} is running.`, 1);
      return { guest: gid, url: readyUrl };
    }

    log(`Creating container ${vmid} on ${req.storage} (${req.diskGB} GB)`, 0.45);
    const createParams: Record<string, string | number> = {
      vmid,
      hostname,
      ostemplate,
      rootfs: `${req.storage}:${req.diskGB}`,
      cores: req.cores,
      memory: req.memoryMB,
      swap: 512,
      net0: `name=eth0,bridge=${bridge},${ipPart}`,
      unprivileged: 1,
      // keyctl and host folders are root@pam-only in Proxmox, so they go into the shell command below instead.
      features: "nesting=1",
      onboot: req.onboot ? 1 : 0,
      start: 0,
      tags,
      description,
    };
    const rootSet: string[] = [];
    rootSet.push("--features nesting=1,keyctl=1");
    if (share) rootSet.push(`--mp0 ${share.hostPath},mp=${req.share!.path}`);
    const upid = await c.post<string>(`/nodes/${node}/lxc`, createParams);
    const exit = await c.waitTask(upid, sub(0.65));
    if (exit !== "OK") throw new HttpError(502, `Creating the container failed: ${exit}`);

    log(`Starting ${req.name}`, 0.75);
    const s = await c.post<string>(`/nodes/${node}/lxc/${vmid}/status/start`);
    const sx = await c.waitTask(s, sub(0.8));
    if (sx !== "OK") throw new HttpError(502, `Starting the container failed: ${sx}`);
    // Proxmox reports a start as OK even when the container stops a moment later.
    await new Promise((r) => setTimeout(r, 3000));
    const st = await c.get<{ status: string }>(`/nodes/${node}/lxc/${vmid}/status/current`).catch(() => null);
    if (st && st.status !== "running") throw new HttpError(502, `${req.name} started and then stopped right away.`, "Open its Logs, or start it from the Proxmox page to see the error.");

    const ip = await this.waitForIp(node, vmid, gid, log);
    const url = appUrl(app, ip, req.webPort);
    if (url) await this.setLauncher(parseGuestId(gid)!, url);

    const inside = app.kind === "oci" ? dockerSetup(app, req.webPort) : (app.setup ?? "apt-get update");
    const finishCommand = [
      `pct set ${vmid} ${rootSet.join(" ")}`,
      `pct reboot ${vmid}`,
      `pct exec ${vmid} -- bash -c ${JSON.stringify(`${PREPARE} && ${inside}`)}`,
    ].join(" && ");
    log(`One step left. In the Proxmox shell, run: ${finishCommand}`, 1);
    return { guest: gid, url, finishCommand };
  }
}

/** Reuse one adapter per connection so caches and rate counters survive between requests. */
export function realAdapter(conn: ProxmoxConn): RealAdapter {
  const g = globalThis as unknown as { __steroidsReal?: { key: string; a: RealAdapter } };
  const key = `${conn.host}|${conn.tokenId}|${conn.secret}|${conn.insecureTLS}`;
  // In dev, hot reload swaps the class; an instance of the old one would lack new methods.
  if (!g.__steroidsReal || g.__steroidsReal.key !== key || !(g.__steroidsReal.a instanceof RealAdapter)) g.__steroidsReal = { key, a: new RealAdapter(conn) };
  return g.__steroidsReal.a;
}
