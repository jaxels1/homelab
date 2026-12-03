import { describe, expect, it } from "vitest";
import { helperCatalog } from "@/lib/catalog";

// The root helper on the node is plain JS; import it the way node would.
const helper = (await import("../../deploy/helper.mjs")) as {
  createArgs: (req: Record<string, unknown>, catalog: ReturnType<typeof helperCatalog>, shares: Record<string, { hostPath: string }>) => { vmid: number; args: string[] };
};

const catalog = helperCatalog();
const ok = {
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

describe("root helper", () => {
  it("builds a pct create with Docker support for a valid request", () => {
    const { vmid, args } = helper.createArgs(ok, catalog, {});
    expect(vmid).toBe(105);
    expect(args.slice(0, 3)).toEqual(["create", "105", ok.ostemplate]);
    expect(args).toContain("nesting=1,keyctl=1");
    expect(args).toContain("name=eth0,bridge=vmbr0,ip=dhcp");
    expect(args[args.indexOf("--tags") + 1]).toBe("steroids;app-filebrowser");
  });

  it("refuses anything that could escape into the host", () => {
    const bad: Record<string, unknown>[] = [
      { appId: "not-an-app" },
      { appId: "../x" },
      { hostname: "a;rm -rf /" },
      { ostemplate: "local:vztmpl/x.tar.zst --mp0 /,mp=/host" },
      { storage: "local-lvm:1 --mp0" },
      { bridge: "vmbr0,ip=1.2.3.4" },
      { ip: "dhcp,gw=1" },
      { cores: 0 },
      { memoryMB: "512" },
      { vmid: 1 },
      { share: { name: "media" } },
    ];
    for (const b of bad) expect(() => helper.createArgs({ ...ok, ...b }, catalog, {}), JSON.stringify(b)).toThrow();
  });

  it("only mounts shared folders it made, at a clean path", () => {
    const shares = { media: { hostPath: "/tank/media" } };
    const { args } = helper.createArgs({ ...ok, share: { name: "media", path: "/srv" } }, catalog, shares);
    expect(args[args.indexOf("--mp0") + 1]).toBe("/tank/media,mp=/srv");
    expect(() => helper.createArgs({ ...ok, share: { name: "media", path: "/srv/../etc" } }, catalog, shares)).toThrow();
    expect(() => helper.createArgs({ ...ok, share: { name: "media", path: "/srv,ro=0" } }, catalog, shares)).toThrow();
  });

  it("has a setup for every container app, with only a checked port left to fill in", () => {
    expect(Object.keys(catalog)).toContain("filebrowser");
    expect(catalog.filebrowser.setup).toContain("-p {{WEB_PORT}}:80");
    // The plain Debian template has no curl, which the Docker install needs.
    expect(catalog.filebrowser.setup.indexOf("apt-get install -y -qq curl")).toBeLessThan(catalog.filebrowser.setup.indexOf("get.docker.com | sh"));
    for (const [id, a] of Object.entries(catalog)) expect(a.setup.replaceAll("{{WEB_PORT}}", "80"), id).not.toMatch(/[`"\\]/);
  });
});
