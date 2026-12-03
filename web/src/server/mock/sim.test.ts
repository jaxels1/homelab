import { describe, expect, it } from "vitest";
import { DemoLab } from "./sim";
import { HttpError } from "../errors";
import { hostnameFrom, parseGuestId } from "../adapter";
import { CATALOG, CATALOG_BY_ID, appUrl, guessApp } from "@/lib/catalog";
import { parseUpid, taskTitle } from "@/lib/tasks";

function clock(start = Date.UTC(2026, 11, 2, 9, 0, 0)) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("demo lab", () => {
  it("reports two nodes with live telemetry and realistic memory", async () => {
    const c = clock();
    const lab = new DemoLab(c.now);
    const ov = await lab.overview();
    expect(ov.mode).toBe("demo");
    expect(ov.nodes.map((n) => n.name)).toEqual(["pve-home", "pve-attic"]);
    const home = ov.nodes[0];
    expect(home.memUsed / home.memTotal).toBeGreaterThan(0.6);
    expect(home.memUsed / home.memTotal).toBeLessThan(0.95);
    expect(home.coreClocks).toHaveLength(6);
    expect(ov.guests.length).toBeGreaterThanOrEqual(10);
    expect(ov.disks.find((d) => d.dev === "/dev/sdb")?.health).toBe("warning");
    expect(ov.tasks.filter((t) => t.type === "vzdump").length).toBeGreaterThanOrEqual(30);
  });

  it("starts a stopped guest through a task that finishes", async () => {
    const c = clock();
    const lab = new DemoLab(c.now);
    const { task } = await lab.guestAction({ node: "pve-home", type: "qemu", vmid: 110 }, "start");
    expect((await lab.overview()).guests.find((g) => g.vmid === 110)?.status).toBe("starting");
    c.advance(3000);
    const ov = await lab.overview();
    expect(ov.guests.find((g) => g.vmid === 110)?.status).toBe("running");
    const detail = await lab.task(task, 0);
    expect(detail.status).toBe("ok");
    expect(detail.lines.at(-1)?.t).toBe("TASK OK");
  });

  it("refuses to start something that is already running", async () => {
    const lab = new DemoLab(clock().now);
    await expect(lab.guestAction({ node: "pve-home", type: "lxc", vmid: 101 }, "start")).rejects.toBeInstanceOf(HttpError);
  });

  it("installs an app, streams its log, and ends with a running guest and a launcher URL", async () => {
    const c = clock();
    const lab = new DemoLab(c.now);
    const res = await lab.install({ app: "jellyfin", name: "Movies", node: "pve-attic", storage: "local-lvm", cores: 2, memoryMB: 2048, diskGB: 8 });
    let ov = await lab.overview();
    expect(ov.guests.find((g) => g.id === res.guest)?.status).toBe("installing");
    c.advance(2500);
    const mid = await lab.task(res.task, 0);
    expect(mid.status).toBe("running");
    expect(mid.lines.length).toBeGreaterThan(2);
    c.advance(20000);
    const done = await lab.task(res.task, mid.next);
    expect(done.status).toBe("ok");
    expect(done.lines.every((l) => l.n > mid.next)).toBe(true);
    expect(done.result?.url).toMatch(/^http:\/\/192\.168\.1\.\d+:8096$/);
    ov = await lab.overview();
    const g = ov.guests.find((x) => x.id === res.guest)!;
    expect(g.status).toBe("running");
    expect(g.app?.id).toBe("jellyfin");
  });

  it("explains why an install can't fit", async () => {
    const lab = new DemoLab(clock().now);
    await expect(lab.install({ app: "truenas", name: "Big NAS", node: "pve-attic", storage: "local-lvm", cores: 2, memoryMB: 64000, diskGB: 32 })).rejects.toThrow(
      /memory free/,
    );
    await expect(lab.install({ app: "jellyfin", name: "Jellyfin", node: "pve-home", storage: "local-lvm", cores: 2, memoryMB: 1024, diskGB: 8 })).rejects.toThrow(
      /already called/,
    );
  });

  it("creates and attaches shared folders with clear rules", async () => {
    const lab = new DemoLab(clock().now);
    const share = await lab.createShare("music", "tank", "pve-home");
    expect(share.hostPath).toBe("/tank/music");
    await expect(lab.createShare("Bad Name", "tank", "pve-home")).rejects.toThrow(/lowercase/);
    await expect(lab.createShare("films", "local-lvm", "pve-home")).rejects.toThrow(/block storage/);
    await expect(lab.attachShare(share.id, { node: "pve-home", type: "qemu", vmid: 100 }, "/music")).rejects.toThrow(/containers/);
    const r = await lab.attachShare(share.id, { node: "pve-home", type: "lxc", vmid: 104 }, "/music");
    expect(r.needsRestart).toBe(true);
  });

  it("changes resources within the machine's limits", async () => {
    const lab = new DemoLab(clock().now);
    await expect(lab.setResources({ node: "pve-home", type: "lxc", vmid: 101 }, 99, 512)).rejects.toThrow(/cores/);
    const r = await lab.setResources({ node: "pve-home", type: "qemu", vmid: 100 }, 2, 6144);
    expect(r.needsRestart).toBe(true);
  });

  it("joins Wi-Fi only with a plausible password", async () => {
    const lab = new DemoLab(clock().now);
    await expect(lab.wifiConnect("pve-home", "Mesh-Home 5G", "short")).rejects.toThrow(/8 characters/);
    const ok = await lab.wifiConnect("pve-home", "Mesh-Home 5G", "correct horse");
    expect(ok.address).toMatch(/^192\.168\./);
    const net = await lab.network("pve-home");
    expect(net.interfaces.find((i) => i.kind === "wireless")?.ssid).toBe("Mesh-Home 5G");
  });

  it("raises power and clocks in Performance", async () => {
    const c = clock();
    const lab = new DemoLab(c.now);
    const quiet = (await lab.overview()).nodes[0];
    await lab.setProfile("performance");
    c.advance(1000);
    const perf = (await lab.overview()).nodes[0];
    expect(perf.powerW!).toBeGreaterThan(quiet.powerW! + 8);
    expect(Math.min(...perf.coreClocks!)).toBeGreaterThanOrEqual(3.6);
  });

  it("backs a machine up and lists the new copy first", async () => {
    const c = clock();
    const lab = new DemoLab(c.now);
    const ref = { node: "pve-home", type: "lxc" as const, vmid: 104 };
    const before = await lab.backups(ref);
    expect(before.backups.length).toBe(3);
    expect(before.targets.map((t) => t.name)).toContain("local");
    await expect(lab.backupNow(ref, "tank")).rejects.toThrow(/can't hold backups/);
    const { task } = await lab.backupNow(ref, "local");
    c.advance(7000);
    expect((await lab.task(task, 0)).status).toBe("ok");
    const after = await lab.backups(ref);
    expect(after.backups.length).toBe(4);
    expect(after.backups[0].notes).toBe("From the dashboard");
  });

  it("restores a running machine from its own backup and starts it again", async () => {
    const c = clock();
    const lab = new DemoLab(c.now);
    const ref = { node: "pve-home", type: "lxc" as const, vmid: 104 };
    const { backups } = await lab.backups(ref);
    await expect(lab.restoreBackup(ref, "local:backup/vzdump-lxc-999-x.tar.zst")).rejects.toThrow(/gone/);
    const g = () => lab.overview().then((o) => o.guests.find((x) => x.id === "pve-home/lxc/104")!);
    expect((await g()).status).toBe("running");
    const { task } = await lab.restoreBackup(ref, backups[1].volid);
    expect((await g()).status).not.toBe("running");
    await expect(lab.restoreBackup(ref, backups[0].volid)).rejects.toThrow(/busy/);
    c.advance(7000);
    expect((await lab.task(task, 0)).status).toBe("ok");
    expect((await g()).status).toBe("running");
  });

  it("brings back a removed app from its backup, with its old ID", async () => {
    const c = clock();
    const lab = new DemoLab(c.now);
    const [paperless] = await lab.removedMachines();
    expect(paperless).toMatchObject({ vmid: 120, name: "Paperless-ngx", type: "lxc" });
    await expect(lab.bringBack("local:backup/vzdump-lxc-999-x.tar.zst")).rejects.toThrow(/gone/);
    const { task, guest } = await lab.bringBack(paperless.backups[1].volid);
    expect(guest).toBe("pve-home/lxc/120");
    await expect(lab.bringBack(paperless.backups[0].volid)).rejects.toThrow(/already coming back/);
    c.advance(6000);
    expect((await lab.task(task, 0)).status).toBe("ok");
    expect((await lab.overview()).guests.find((g) => g.id === guest)?.status).toBe("running");
    expect(await lab.removedMachines()).toEqual([]);
  });

  it("never gives a new app the ID of a removed one that still has backups", async () => {
    const lab = new DemoLab(clock().now);
    const opts = await lab.installOptions("uptime-kuma");
    expect(opts.nextId).not.toBe(120);
    const home = { node: "pve-home", type: "lxc" as const, vmid: 104 };
    await lab.uninstall(home);
    expect((await lab.removedMachines()).map((m) => m.vmid)).toContain(104);
    expect((await lab.installOptions("uptime-kuma")).nextId).not.toBe(104);
  });

  it("adds machines to its own nightly job and leaves Proxmox's alone", async () => {
    const lab = new DemoLab(clock().now);
    const home = { node: "pve-home", type: "lxc" as const, vmid: 104 };
    const attic = { node: "pve-attic", type: "lxc" as const, vmid: 106 };
    expect((await lab.backups(home)).nightly).toMatchObject({ on: true, ours: false });
    await expect(lab.setNightly(home, false, "local")).rejects.toThrow(/made in Proxmox/);
    expect((await lab.backups(attic)).nightly.on).toBe(false);
    expect(await lab.setNightly(attic, true, "local")).toMatchObject({ on: true, ours: true, schedule: "02:00" });
    expect(await lab.setNightly(attic, false, "local")).toMatchObject({ on: false });
  });

  it("returns an hour of history ending now", async () => {
    const lab = new DemoLab(clock().now);
    const h = await lab.history("pve-home", "hour");
    expect(h).toHaveLength(60);
    expect(h[h.length - 1].t).toBeGreaterThan(h[0].t);
  });
});

describe("catalog", () => {
  it("has at least 12 apps including the required ones", () => {
    expect(CATALOG.length).toBeGreaterThanOrEqual(12);
    for (const id of ["crafty", "filebrowser", "samba", "truenas", "openmediavault", "jellyfin", "immich", "pihole", "home-assistant", "npm", "vaultwarden"])
      expect(CATALOG_BY_ID[id], id).toBeDefined();
  });

  it("describes each install method completely", () => {
    for (const a of CATALOG) {
      if (a.kind === "oci") expect(a.image, a.id).toMatch(/^[a-z0-9.-]+\/[a-z0-9._/-]+:[a-z0-9._-]+$/);
      if (a.kind === "compose") expect(a.setup, a.id).toBeTruthy();
      if (a.kind === "vm-iso") expect(a.isoPage, a.id).toMatch(/^https:\/\//);
      expect(a.resources.light.memoryMB).toBeLessThanOrEqual(a.resources.heavy.memoryMB);
    }
  });

  it("builds launcher URLs without default ports", () => {
    expect(appUrl(CATALOG_BY_ID.pihole, "10.0.0.5")).toBe("http://10.0.0.5/admin");
    expect(appUrl(CATALOG_BY_ID.jellyfin, "10.0.0.5")).toBe("http://10.0.0.5:8096");
    expect(appUrl(CATALOG_BY_ID.crafty, "10.0.0.5")).toBe("https://10.0.0.5:8443");
    expect(appUrl(CATALOG_BY_ID.valheim, "10.0.0.5")).toBeUndefined();
  });

  it("recognises apps by tag or name", () => {
    expect(guessApp("whatever", ["app-jellyfin"])?.id).toBe("jellyfin");
    expect(guessApp("pihole", [])?.id).toBe("pihole");
    expect(guessApp("win11-lab", [])).toBeUndefined();
  });
});

describe("helpers", () => {
  it("makes safe hostnames", () => {
    expect(hostnameFrom("My Movies!")).toBe("my-movies");
    expect(hostnameFrom("Ünïcode Café")).toBe("unicode-cafe");
    expect(hostnameFrom("***")).toBe("app");
  });

  it("parses guest ids and UPIDs", () => {
    expect(parseGuestId("pve/lxc/101")).toEqual({ node: "pve", type: "lxc", vmid: 101 });
    expect(parseGuestId("pve/docker/1")).toBeNull();
    expect(parseUpid("UPID:pve:0000ABCD:00001234:6746A1B0:vzstart:101:root@pam:")?.node).toBe("pve");
    expect(taskTitle("vzstart", "101", "Pi-hole")).toBe("Start Pi-hole");
    expect(taskTitle("aptupdate", undefined)).toBe("Check for updates");
  });
});

describe("uninstall", () => {
  it("deletes app-store apps and refuses anything else", async () => {
    const lab = new DemoLab(Date.now);
    const guests = (await lab.overview()).guests;
    const app = guests.find((g) => g.tags.includes("steroids") && !["starting", "stopping", "installing"].includes(g.status))!;
    const other = guests.find((g) => !g.tags.includes("steroids"));
    await lab.uninstall(app);
    expect((await lab.overview()).guests.some((g) => g.id === app.id)).toBe(false);
    if (other) await expect(lab.uninstall(other)).rejects.toThrow(/app store/);
  });
});
