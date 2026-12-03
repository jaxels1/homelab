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

describe("chosen passwords", () => {
  const h = helper as unknown as { checkPassword: (pw: unknown, app: unknown) => string | undefined };
  it("reads the password from a file inside the container, never from the command", () => {
    const fb = catalog.filebrowser.setupWithPassword!;
    expect(fb).toContain("PW=$(cat /root/.app-password) && rm -f /root/.app-password");
    expect(fb).toContain('--password "$(docker run --rm --entrypoint filebrowser docker.io/filebrowser/filebrowser:latest hash "$PW")"');
    expect(catalog.pihole.setupWithPassword).toContain('-e FTLCONF_webserver_api_password="$PW"');
    expect(catalog.npm.setupWithPassword).toContain('-e INITIAL_ADMIN_PASSWORD="$PW"');
    // Without a password the setups stay plain, and apps that can't take one don't offer it.
    expect(catalog.filebrowser.setup).not.toContain("PW");
    expect(catalog.jellyfin.setupWithPassword).toBeUndefined();
  });

  it("checks the password before anything is created", () => {
    expect(h.checkPassword(undefined, catalog.filebrowser)).toBeUndefined();
    expect(h.checkPassword("", catalog.filebrowser)).toBeUndefined();
    expect(h.checkPassword("correct horse battery", catalog.filebrowser)).toBe("correct horse battery");
    expect(() => h.checkPassword("short", catalog.filebrowser)).toThrow(/12/);
    expect(() => h.checkPassword("line\nbreak-password", catalog.filebrowser)).toThrow();
    expect(() => h.checkPassword("long-enough-pw", catalog.jellyfin)).toThrow();
  });
});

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
