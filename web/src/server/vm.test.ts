import { describe, expect, it, vi } from "vitest";
import { CATALOG_BY_ID } from "@/lib/catalog";

vi.mock("server-only", () => ({}));
const { vmHardware } = await import("./pve/real");

describe("virtual machine hardware", () => {
  it("gives Windows 11 UEFI, secure boot, a TPM, and a disk and network card it has drivers for", () => {
    const hw = vmHardware(CATALOG_BY_ID["windows-11"], "local-lvm", 64, undefined, "vmbr0");
    expect(hw).toMatchObject({
      ostype: "win11",
      machine: "q35",
      bios: "ovmf",
      efidisk0: "local-lvm:1,efitype=4m,pre-enrolled-keys=1",
      tpmstate0: "local-lvm:1,version=v2.0",
      sata0: "local-lvm:64",
      net0: "e1000,bridge=vmbr0",
      boot: "order=sata0;ide2",
    });
    expect(hw).not.toHaveProperty("scsi0");
  });

  it("gives Windows 10 UEFI without the TPM", () => {
    const hw = vmHardware(CATALOG_BY_ID["windows-10"], "local-lvm", 48, undefined, "vmbr0");
    expect(hw).toMatchObject({ ostype: "win10", bios: "ovmf", sata0: "local-lvm:48" });
    expect(hw).not.toHaveProperty("tpmstate0");
  });

  it("keeps Linux machines on the fast virtio hardware, with a files disk for NAS apps", () => {
    expect(vmHardware(CATALOG_BY_ID["ubuntu-desktop"], "local-lvm", 32, undefined, "vmbr0")).toEqual({
      ostype: "l26",
      scsihw: "virtio-scsi-single",
      scsi0: "local-lvm:32,iothread=1",
      net0: "virtio,bridge=vmbr0",
      boot: "order=scsi0;ide2",
    });
    expect(vmHardware(CATALOG_BY_ID.truenas, "local-lvm", 32, 100, "vmbr0")).toMatchObject({ scsi1: "local-lvm:100,iothread=1" });
  });
});
