import { describe, expect, it } from "vitest";
import { newestTrueNas, newestUbuntuLts, omvFromRedirect, ubuntuDesktopIso } from "./pve/isos";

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

describe("finding the newest Ubuntu Desktop", () => {
  it("picks the newest long-term release series, skipping in-between releases", () => {
    const root = ['href="22.04/"', 'href="24.04/"', 'href="24.04.5/"', 'href="25.10/"', 'href="26.04/"', 'href="26.10/"', 'href="27.04/"'].join("\n");
    expect(newestUbuntuLts(root)).toBe("26.04");
    expect(newestUbuntuLts("nothing")).toBeNull();
  });

  it("picks the newest point release in that series", () => {
    const dir = "ubuntu-26.04-desktop-amd64.iso ubuntu-26.04.1-desktop-amd64.iso ubuntu-26.04.1-live-server-amd64.iso";
    expect(ubuntuDesktopIso(dir, "26.04")).toEqual({
      name: "ubuntu-26.04.1-desktop-amd64.iso",
      url: "https://releases.ubuntu.com/26.04/ubuntu-26.04.1-desktop-amd64.iso",
      version: "26.04.1",
    });
    expect(ubuntuDesktopIso("ubuntu-24.04.5-desktop-amd64.iso", "26.04")).toBeNull();
  });
});
