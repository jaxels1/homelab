/** Which physical disks each storage sits on, from Proxmox's disk, ZFS and LVM listings. */

export interface RawDiskEntry {
  devpath: string;
  /** Set on partitions: the whole disk they belong to. */
  parent?: string;
  by_id_link?: string;
}

export interface StorageDef {
  storage: string;
  type: string;
  /** zfspool: pool or dataset, like `rpool/data` */
  pool?: string;
  /** lvm, lvmthin */
  vgname?: string;
  /** dir */
  path?: string;
}

export interface ZfsPool {
  name: string;
  /** Leaf device names from `zpool status`: `sdb`, `sdb1`, `nvme0n1p3` or `ata-…-part1`. */
  leaves: string[];
}

export interface VolumeGroup {
  name: string;
  /** Physical volumes, like `/dev/sda3`. */
  pvs: string[];
}

/** Every leaf name in a Proxmox tree (`children` nested, `leaf: 1` at the ends). */
export function leafNames(node: { name?: string; leaf?: number; children?: unknown[] } | undefined): string[] {
  if (!node) return [];
  const kids = (node.children ?? []) as { name?: string; leaf?: number; children?: unknown[] }[];
  if (!kids.length) return node.leaf && node.name ? [node.name] : [];
  return kids.flatMap((k) => leafNames(k));
}

/**
 * Storage name to the whole disks under it. A storage that can't be traced
 * (network storage, a directory on an unknown mount) is left out.
 */
export function storageDisks(disks: RawDiskEntry[], storages: StorageDef[], zfs: ZfsPool[], vgs: VolumeGroup[]): Map<string, Set<string>> {
  const whole = (dev: string) => disks.find((d) => d.devpath === dev)?.parent ?? (disks.some((d) => d.devpath === dev) ? dev : undefined);
  const byLeaf = (leaf: string): string | undefined => {
    if (leaf.startsWith("/dev/")) return whole(leaf);
    const direct = whole(`/dev/${leaf}`);
    if (direct) return direct;
    // by-id names: the whole disk's link, optionally with -partN.
    const base = leaf.replace(/-part\d+$/, "");
    return disks.find((d) => !d.parent && d.by_id_link?.split("/").pop() === base)?.devpath;
  };
  const resolve = (names: string[]) => new Set(names.map(byLeaf).filter((d): d is string => !!d));
  const zfsDisks = (pool: string) => resolve(zfs.find((z) => z.name === pool)?.leaves ?? []);
  const vgDisks = (vg: string) => resolve(vgs.find((v) => v.name === vg)?.pvs ?? []);

  const out = new Map<string, Set<string>>();
  for (const s of storages) {
    let set: Set<string> | undefined;
    if (s.type === "zfspool" && s.pool) set = zfsDisks(s.pool.split("/")[0]);
    else if ((s.type === "lvm" || s.type === "lvmthin") && s.vgname) set = vgDisks(s.vgname);
    else if (s.type === "dir" && s.path?.startsWith("/var/lib/vz")) {
      // The installer's own "local": on the root disk, which is the pve volume group or the rpool ZFS pool.
      if (vgs.some((v) => v.name === "pve")) set = vgDisks("pve");
      else if (zfs.some((z) => z.name === "rpool")) set = zfsDisks("rpool");
    } else if (s.type === "dir" && s.path) {
      // A directory inside a ZFS pool's mountpoint (`/tank/...`) sits on that pool.
      const top = s.path.split("/").filter(Boolean)[0];
      if (top && zfs.some((z) => z.name === top)) set = zfsDisks(top);
    }
    if (set?.size) out.set(s.storage, set);
  }
  return out;
}
