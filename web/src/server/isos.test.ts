import { describe, expect, it } from "vitest";
import { newestTrueNas, omvFromRedirect } from "./pve/isos";

describe("finding the newest NAS installer", () => {
  it("picks the newest stable TrueNAS, skipping betas and nightlies", () => {
    const page = [
      '<a href="https://iso.sys.truenas.net/TrueNAS-27-RC/27.0.0-RC.1/TrueNAS-27.0.0-RC.1.iso">RC</a>',
      '<a href="https://download.sys.truenas.net/TrueNAS-SCALE-Goldeye/25.10.8/TrueNAS-SCALE-25.10.8.iso.sha256">sum</a>',
      '<a href="https://download.sys.truenas.net/TrueNAS-SCALE-Fangtooth/25.04.2.6/TrueNAS-SCALE-25.04.2.6.iso">old</a>',
      '<a href="https://download.sys.truenas.net/TrueNAS-SCALE-Goldeye/25.10.8/TrueNAS-SCALE-25.10.8.iso">current</a>',
    ].join("\n");
    expect(newestTrueNas(page)).toEqual({
      name: "TrueNAS-SCALE-25.10.8.iso",
      url: "https://download.sys.truenas.net/TrueNAS-SCALE-Goldeye/25.10.8/TrueNAS-SCALE-25.10.8.iso",
      version: "25.10.8",
    });
    // Later releases dropped "SCALE" from the name.
    expect(newestTrueNas('"https://download.sys.truenas.net/TrueNAS-26/26.0.1/TrueNAS-26.0.1.iso" ' + page)?.name).toBe("TrueNAS-26.0.1.iso");
    expect(newestTrueNas("nothing here")).toBeNull();
  });

  it("turns SourceForge's redirect into a plain OpenMediaVault link", () => {
    const loc = "https://downloads.sourceforge.net/project/openmediavault/iso/8.3.1/openmediavault_8.3.1-amd64.iso?ts=abc&use_mirror=x&r=";
    expect(omvFromRedirect(loc)).toEqual({
      name: "openmediavault_8.3.1-amd64.iso",
      url: "https://downloads.sourceforge.net/project/openmediavault/iso/8.3.1/openmediavault_8.3.1-amd64.iso",
      version: "8.3.1",
    });
    expect(omvFromRedirect("https://evil.example/x.iso")).toBeNull();
    expect(omvFromRedirect(undefined)).toBeNull();
  });
});
