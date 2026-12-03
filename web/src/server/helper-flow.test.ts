import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { helperCatalog } from "@/lib/catalog";

// Run the helper's install against a pretend pct and pvesh, to check what it asks Proxmox to do and in what order.

const calls: string[][] = [];
let fail: (args: string[]) => string | null = () => null;
let baseConfig: Record<string, unknown> | null = null;

vi.mock("node:child_process", () => ({
  spawn: (cmd: string, args: string[]) => {
    calls.push([cmd, ...args]);
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => {} });
    setImmediate(() => {
      const err = fail([cmd, ...args]);
      let out = "";
      if (cmd === "pvesh" && args[1] === "/cluster/resources") out = JSON.stringify([{ vmid: 100 }, { vmid: 9000 }]);
      else if (cmd === "pvesh" && /\/lxc\/\d+\/config$/.test(args[1])) out = baseConfig ? JSON.stringify(baseConfig) : "";
      if (out) p.stdout.emit("data", Buffer.from(out + "\n"));
      if (err) p.stderr.emit("data", Buffer.from(err + "\n"));
      const code = err || (cmd === "pvesh" && /\/config$/.test(args[1]) && !baseConfig) ? 1 : 0;
      p.emit("close", code);
    });
    return p;
  },
}));

const dir = mkdtempSync(path.join(os.tmpdir(), "helper-flow-"));
process.env.STATE_DIRECTORY = dir;
process.env.HELPER_CATALOG = path.join(dir, "catalog.json");
writeFileSync(process.env.HELPER_CATALOG, JSON.stringify(helperCatalog()));

const { ops } = (await import("../../deploy/helper.mjs")) as unknown as {
  ops: { install: (req: unknown, log: (l: string) => void) => Promise<{ vmid: number; cloned: boolean }> };
};
const registry = () => JSON.parse(readFileSync(path.join(dir, "managed.json"), "utf8"));

const req = {
  op: "install",
  appId: "filebrowser",
  vmid: 105,
  hostname: "file-browser",
  ostemplate: "local:vztmpl/debian-13-standard_13.1-2_amd64.tar.zst",
  storage: "local-lvm",
  diskGB: 4,
  cores: 1,
  memoryMB: 512,
  bridge: "vmbr0",
};
const pct = () => calls.filter((c) => c[0] === "pct").map((c) => c.slice(1, 3).join(" "));

beforeEach(() => {
  calls.length = 0;
  fail = () => null;
  baseConfig = null;
  writeFileSync(path.join(dir, "managed.json"), JSON.stringify({ managed: {}, shares: {}, base: null }));
});

describe("installing through the Docker-ready base", () => {
  it("builds the base the first time, at the first free ID from 9000, then copies it", async () => {
    const r = await ops.install(req, () => {});
    expect(r).toEqual({ vmid: 105, cloned: true });
    expect(pct()).toEqual([
      "create 9001",
      "start 9001",
      "exec 9001",
      "exec 9001",
      "shutdown 9001",
      "template 9001",
      "clone 9001",
      "set 105",
      "resize 105",
      "start 105",
      "exec 105",
      "exec 105",
    ]);
    const reg = registry();
    expect(reg.base).toMatchObject({ vmid: 9001, storage: "local-lvm", diskGB: 2 });
    expect(reg.managed["105"]).toMatchObject({ appId: "filebrowser" });
  });

  it("only copies when a current base is there", async () => {
    writeFileSync(path.join(dir, "managed.json"), JSON.stringify({ managed: {}, shares: {}, base: { vmid: 9000, ostemplate: req.ostemplate, storage: "local-lvm", diskGB: 2, at: new Date().toISOString() } }));
    baseConfig = { template: 1, tags: "steroids-base" };
    await ops.install(req, () => {});
    expect(pct()).toEqual(["clone 9000", "set 105", "resize 105", "start 105", "exec 105", "exec 105"]);
  });

  it("makes a plain container when the copy fails, and still installs the app", async () => {
    writeFileSync(path.join(dir, "managed.json"), JSON.stringify({ managed: {}, shares: {}, base: { vmid: 9000, ostemplate: req.ostemplate, storage: "local-lvm", diskGB: 2, at: new Date().toISOString() } }));
    baseConfig = { template: 1, tags: "steroids-base" };
    fail = (a) => (a[1] === "clone" ? "storage does not support templates" : null);
    const logs: string[] = [];
    const r = await ops.install(req, (l) => logs.push(l));
    expect(r.cloned).toBe(false);
    expect(pct()).toEqual(["clone 9000", "create 105", "start 105", "exec 105"]);
    expect(logs.join("\n")).toMatch(/Couldn't use the Docker-ready base.*Making a plain container instead/);
  });

  it("removes the copy if its settings can't be applied, then falls back", async () => {
    writeFileSync(path.join(dir, "managed.json"), JSON.stringify({ managed: {}, shares: {}, base: { vmid: 9000, ostemplate: req.ostemplate, storage: "local-lvm", diskGB: 2, at: new Date().toISOString() } }));
    baseConfig = { template: 1, tags: "steroids-base" };
    fail = (a) => (a[1] === "set" ? "bad option" : null);
    await ops.install(req, () => {});
    expect(pct()).toEqual(["clone 9000", "set 105", "stop 105", "destroy 105", "create 105", "start 105", "exec 105"]);
    expect(registry().managed["105"]).toBeTruthy();
  });

  it("forgets a base someone deleted and builds a new one", async () => {
    writeFileSync(path.join(dir, "managed.json"), JSON.stringify({ managed: {}, shares: {}, base: { vmid: 9000, ostemplate: req.ostemplate, storage: "local-lvm", diskGB: 2, at: new Date().toISOString() } }));
    baseConfig = null;
    await ops.install(req, () => {});
    expect(pct()[0]).toBe("create 9001");
    expect(registry().base.vmid).toBe(9001);
  });

  it("refuses a bad request before touching anything", async () => {
    await expect(ops.install({ ...req, hostname: "x;rm -rf /" }, () => {})).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});
