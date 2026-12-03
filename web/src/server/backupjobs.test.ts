import { describe, expect, it } from "vitest";
import { NIGHTLY_ID, covers, hostFolders, nameFromNotes, nextVmids, nightlyFor, parseBackupConfig, restoreBlocker } from "./backupjobs";

describe("backup jobs", () => {
  it("knows which machines a job covers", () => {
    expect(covers({ id: "a", vmid: "100,101" }, "pve", 101)).toBe(true);
    expect(covers({ id: "a", vmid: "100,101" }, "pve", 102)).toBe(false);
    expect(covers({ id: "a", all: 1, exclude: "105" }, "pve", 104)).toBe(true);
    expect(covers({ id: "a", all: 1, exclude: "105" }, "pve", 105)).toBe(false);
    expect(covers({ id: "a", all: 1, node: "other" }, "pve", 104)).toBe(false);
    expect(covers({ id: "a", all: 1, enabled: 0 }, "pve", 104)).toBe(false);
  });

  it("prefers a job made in Proxmox over the dashboard's own", () => {
    const jobs = [
      { id: NIGHTLY_ID, vmid: "104", schedule: "02:00", storage: "local" },
      { id: "backup-1", all: 1, schedule: "sun 01:00", storage: "nas" },
    ];
    expect(nightlyFor(jobs, "pve", 104)).toMatchObject({ on: true, ours: false, schedule: "sun 01:00" });
    expect(nightlyFor([jobs[0]], "pve", 104)).toMatchObject({ on: true, ours: true, keep: 7 });
    expect(nightlyFor([jobs[0]], "pve", 106)).toMatchObject({ on: false, ours: false, storage: "local" });
  });

  it("adds and removes one machine without touching the rest", () => {
    expect(nextVmids({ id: NIGHTLY_ID, vmid: "110,104" }, 106, true)).toEqual(["104", "106", "110"]);
    expect(nextVmids({ id: NIGHTLY_ID, vmid: "104,106" }, 106, false)).toEqual(["104"]);
    expect(nextVmids(undefined, 106, true)).toEqual(["106"]);
    expect(nextVmids({ id: NIGHTLY_ID, vmid: "104" }, 104, true)).toEqual(["104"]);
  });
});

describe("apps without a backup", () => {
  const guests = [
    { id: "a", node: "pve", vmid: 100, app: {}, status: "running" },
    { id: "b", node: "pve", vmid: 101, app: {}, status: "running" },
    { id: "c", node: "pve", vmid: 102, status: "running" },
  ];
  it("lists apps no job covers, and says nothing when a pool job might", async () => {
    const { unprotected } = await import("./backupjobs");
    expect(unprotected(guests, [{ id: "x", vmid: "100" }])).toEqual(["b"]);
    expect(unprotected(guests, [{ id: "x", vmid: "100" }, { id: "y", pool: "media" }])).toEqual([]);
  });

  it("refuses a restore that would erase a disk the backups leave out", () => {
    expect(restoreBlocker("lxc", { rootfs: "local-lvm:vm-100-disk-0,size=8G", mp0: "/tank/media,mp=/media" })).toBeUndefined();
    expect(restoreBlocker("lxc", { mp0: "local-lvm:vm-100-disk-1,mp=/data,size=50G" })).toMatch(/extra disk/);
    expect(restoreBlocker("lxc", { mp0: "local-lvm:vm-100-disk-1,mp=/data,backup=1,size=50G" })).toBeUndefined();
    expect(restoreBlocker("qemu", { scsi0: "local-lvm:vm-101-disk-0,size=32G", ide2: "local:iso/x.iso,media=cdrom" })).toBeUndefined();
    expect(restoreBlocker("qemu", { scsi1: "tank:vm-101-disk-1,backup=0,size=1T" })).toMatch(/disk/);
    expect(restoreBlocker("qemu", { ide2: "none,media=cdrom" })).toBeUndefined();
  });

  it("reads a name and settings out of a backup", () => {
    expect(nameFromNotes("Jellyfin, nightly")).toBe("Jellyfin");
    expect(nameFromNotes("Home Assistant")).toBe("Home Assistant");
    expect(nameFromNotes("")).toBeUndefined();
    const cfg = parseBackupConfig("arch: amd64\nhostname: paperless\nrootfs: local-lvm:vm-120-disk-0,size=16G\nmp0: /tank/docs,mp=/docs\n#a comment: no\n\n[snap1]\nhostname: old\n");
    expect(cfg).toMatchObject({ hostname: "paperless", rootfs: "local-lvm:vm-120-disk-0,size=16G" });
    expect(hostFolders(cfg)).toEqual(["/tank/docs"]);
  });

  it("finds shared folders on a container", () => {
    expect(hostFolders({ mp0: "/tank/media,mp=/media", mp1: "local-lvm:vm-1-disk-1,mp=/x", rootfs: "/x" })).toEqual(["/tank/media"]);
  });
});
