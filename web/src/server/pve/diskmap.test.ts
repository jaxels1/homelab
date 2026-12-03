import { describe, expect, it } from "vitest";
import { leafNames, storageDisks } from "./diskmap";

// Shaped like a real single-disk install plus a two-disk ZFS mirror.
const disks = [
  { devpath: "/dev/sda", by_id_link: "/dev/disk/by-id/scsi-35000cca25dcb27c7" },
  { devpath: "/dev/sda1", parent: "/dev/sda" },
  { devpath: "/dev/sda3", parent: "/dev/sda" },
  { devpath: "/dev/sdb", by_id_link: "/dev/disk/by-id/ata-WDC_WD40EFZX-68AWUN0_WD-1" },
  { devpath: "/dev/sdc" },
  { devpath: "/dev/sdc1", parent: "/dev/sdc" },
  { devpath: "/dev/nvme0n1" },
];

describe("storageDisks", () => {
  it("traces LVM, ZFS (by name and by-id) and the installer's local directory", () => {
    const lvm = { leaf: 0, children: [{ leaf: 0, name: "pve", children: [{ leaf: 1, name: "/dev/sda3" }] }] };
    const zpool = { name: "tank", children: [{ name: "mirror-0", leaf: 0, children: [{ name: "ata-WDC_WD40EFZX-68AWUN0_WD-1-part1", leaf: 1 }, { name: "sdc1", leaf: 1 }] }] };
    const map = storageDisks(
      disks,
      [
        { storage: "local-lvm", type: "lvmthin", vgname: "pve" },
        { storage: "local", type: "dir", path: "/var/lib/vz" },
        { storage: "tank", type: "zfspool", pool: "tank/vms" },
        { storage: "films", type: "dir", path: "/tank/films" },
        { storage: "nas", type: "nfs" },
        { storage: "usb", type: "dir", path: "/mnt/usb" },
      ],
      [{ name: "tank", leaves: leafNames(zpool) }],
      lvm.children.map((v) => ({ name: v.name, pvs: leafNames(v) })),
    );
    expect([...map.get("local-lvm")!]).toEqual(["/dev/sda"]);
    expect([...map.get("local")!]).toEqual(["/dev/sda"]);
    expect([...map.get("tank")!].sort()).toEqual(["/dev/sdb", "/dev/sdc"]);
    expect([...map.get("films")!].sort()).toEqual(["/dev/sdb", "/dev/sdc"]);
    expect(map.has("nas")).toBe(false);
    expect(map.has("usb")).toBe(false);
  });

  it("uses rpool for local when there is no pve volume group", () => {
    const map = storageDisks(disks, [{ storage: "local", type: "dir", path: "/var/lib/vz" }], [{ name: "rpool", leaves: ["nvme0n1"] }], []);
    expect([...map.get("local")!]).toEqual(["/dev/nvme0n1"]);
  });
});
