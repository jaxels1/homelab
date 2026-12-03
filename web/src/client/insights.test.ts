import { describe, expect, it } from "vitest";
import { DemoLab } from "@/server/mock/sim";
import { bytes, diskSize, duration, gb, greeting, plural, rate } from "@/lib/format";
import type { Overview } from "@/lib/types";
import { insights } from "./insights";

const at = () => Date.UTC(2026, 11, 2, 9, 0, 0);

async function demo(): Promise<Overview> {
  return new DemoLab(at).overview();
}

describe("insights", () => {
  it("puts the failing disk first", async () => {
    const list = insights(await demo());
    expect(list[0].id).toBe("disk:/dev/sdb");
    expect(list[0].action?.href).toBe("/storage");
  });

  it("falls back to a calm line when nothing needs attention", async () => {
    const ov = await demo();
    const calm: Overview = {
      ...ov,
      disks: ov.disks.map((d) => ({ ...d, health: "ok" as const })),
      pools: ov.pools.map((p) => ({ ...p, used: p.total * 0.2, atRisk: false })),
      nodes: ov.nodes.map((n) => ({ ...n, online: true, memUsed: n.memTotal * 0.5 })),
      tasks: [],
      updates: [],
      unprotected: [],
      guests: ov.guests.map((g) => ({ ...g, status: "running" as const, cpu: 0.2 })),
      profile: "quiet",
    };
    const list = insights(calm);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe("calm");
    // No backup has run, so it mustn't claim one went through.
    expect(list[0].text).not.toMatch(/backup/);
    const okNight = { id: "UPID:x", node: "pve-home", type: "vzdump", title: "Scheduled backup", user: "root@pam", start: 1, end: 2, status: "ok" as const };
    expect(insights({ ...calm, tasks: [okNight] })[0].text).toMatch(/last backup went through/);
  });

  it("lists the apps that use a folder on the failing disk", async () => {
    const ov = await demo();
    expect(ov.atRisk?.sort()).toEqual(["pve-home/lxc/104", "pve-home/lxc/105"]);
  });

  it("names apps that no nightly backup covers and opens the first", async () => {
    const ov = await demo();
    expect(ov.unprotected?.length).toBeGreaterThan(0);
    const n = insights(ov).find((i) => i.id === "nobackup");
    expect(n?.action?.guest).toBe(ov.unprotected![0]);
    expect(n?.action?.focus).toBe("guest-backups");
    expect(insights({ ...ov, unprotected: undefined }).some((i) => i.id === "nobackup")).toBe(false);
  });

  it("counts consecutive failed backups from the newest", async () => {
    const ov = await demo();
    const base = { node: ov.nodes[0].name, type: "vzdump", user: "root@pam", end: 0 };
    const tasks = [
      { ...base, id: "a", start: 300, status: "error" },
      { ...base, id: "b", start: 200, status: "error" },
      { ...base, id: "c", start: 100, status: "ok" },
    ] as unknown as Overview["tasks"];
    const hit = insights({ ...ov, tasks }).find((i) => i.id === "backups");
    expect(hit?.text).toMatch(/2 nights running/);
    expect(hit?.action?.task).toBe("a");
  });
});

describe("format", () => {
  it("formats sizes in binary units", () => {
    expect(bytes(0)).toBe("0 B");
    expect(bytes(1536)).toBe("1.5 KB");
    expect(bytes(500 * 1024 ** 3)).toBe("500 GB");
    expect(diskSize(500_107_862_016)).toBe("500 GB");
    expect(diskSize(4e12)).toBe("4 TB");
  });
  it("formats bit rates", () => {
    expect(rate(125_000)).toEqual({ value: "1.0", unit: "Mbit/s" });
    expect(rate(3)).toEqual({ value: "24", unit: "bit/s" });
  });
  it("formats durations and sizes in MB", () => {
    expect(duration(41 * 86400 + 3 * 3600)).toBe("41 days, 3 h");
    expect(duration(30)).toBe("1 min");
    expect(gb(2048)).toBe("2 GB");
    expect(gb(512)).toBe("512 MB");
  });
  it("greets by the hour and pluralizes", () => {
    expect(greeting(new Date(2026, 0, 1, 3))).toBe("Up late");
    expect(greeting(new Date(2026, 0, 1, 20))).toBe("Good evening");
    expect(plural(1, "core")).toBe("1 core");
    expect(plural(4, "core")).toBe("4 cores");
  });
});
