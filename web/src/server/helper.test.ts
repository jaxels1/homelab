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

describe("updates", () => {
  it("compares release versions", async () => {
    const { isNewer } = await import("./pve/updates");
    expect(isNewer("v0.2.0", "v0.1.9")).toBe(true);
    expect(isNewer("v0.1.10", "v0.1.9")).toBe(true);
    expect(isNewer("v0.1.2", "v0.1.2")).toBe(false);
    expect(isNewer("v0.1.1", "v0.1.2")).toBe(false);
    expect(isNewer("v0.1.2", "dev")).toBe(true);
    expect(isNewer("nonsense", "v0.1.0")).toBe(false);
  });

  it("shows what changed in a release, without the install line every release repeats", async () => {
    const { cleanNotes } = await import("./pve/updates");
    const body = '- Faster installs\r\n- Fix logs\n\nInstall from the Proxmox shell:\n\n```\nbash -c "$(curl -fsSL x)"\n```';
    expect(cleanNotes(body)).toBe("- Faster installs\n- Fix logs");
    expect(cleanNotes('Install from the Proxmox shell:\n\n```\nbash x\n```')).toBeUndefined();
    expect(cleanNotes(null)).toBeUndefined();
  });

  it("keeps an app's data and settings when it updates, and rolls back if the new one fails", () => {
    const up = catalog.pihole.update!;
    expect(up).toContain("--volumes-from pihole-old");
    expect(up).toContain("grep -E '^(FTLCONF_webserver_api_password)='");
    expect(up).toContain("--env-file /root/.app-env");
    expect(up).toContain("-p {{WEB_PORT}}:80");
    expect(up).toMatch(/else echo 'The new version did not start.*docker rename pihole-old pihole; docker start pihole/);
    expect(catalog.valheim.update).toContain("^(SERVER_NAME|WORLD_NAME|SERVER_PASS|SERVER_PASS)=");
    expect(catalog.immich.update).toContain("cd /opt/immich && docker compose pull && docker compose up -d");
    expect(catalog.filebrowser.check).toContain("echo UPDATE");
  });
});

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

  it("tells you how to sign in to every app, and what changes when you skip the password", async () => {
    const { CATALOG, CATALOG_BY_ID, signInFor } = await import("@/lib/catalog");
    for (const a of CATALOG) expect(signInFor(a).how.length, a.id).toBeGreaterThan(20);
    expect(signInFor(CATALOG_BY_ID.filebrowser)).toEqual({ user: "admin", how: "Use the password you chose." });
    expect(signInFor(CATALOG_BY_ID.filebrowser, true).how).toMatch(/Logs/);
    expect(signInFor(CATALOG_BY_ID.audiobookshelf).user).toBe("root");
    // Every app that takes a password says what happens without one.
    for (const a of CATALOG.filter((x) => x.password)) expect(signInFor(a, true).how, a.id).not.toBe(signInFor(a).how);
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

  it("copies the Docker-ready base with the app's own settings and a new network card", () => {
    const h = helper as unknown as { cloneSteps: (r: unknown, c: unknown, s: unknown, b: unknown) => { vmid: number; clone: string[]; set: string[]; resize: string[] | null; fits: boolean } };
    const base = { vmid: 9000, diskGB: 2 };
    const s = h.cloneSteps({ ...ok, share: { name: "media", path: "/srv" } }, catalog, { media: { hostPath: "/tank/media" } }, base);
    expect(s.clone).toEqual(["clone", "9000", "105", "--hostname", "file-browser", "--full", "1", "--storage", "local-lvm"]);
    expect(s.set.slice(0, 2)).toEqual(["set", "105"]);
    expect(s.set[s.set.indexOf("--net0") + 1]).toBe("name=eth0,bridge=vmbr0,ip=dhcp");
    expect(s.set[s.set.indexOf("--tags") + 1]).toBe("steroids;app-filebrowser");
    expect(s.set[s.set.indexOf("--mp0") + 1]).toBe("/tank/media,mp=/srv");
    expect(s.resize).toEqual(["resize", "105", "rootfs", "4G"]);
    expect(h.cloneSteps({ ...ok, diskGB: 2 }, catalog, {}, base).resize).toBeNull();
    // Smaller than the base can't be a copy; the helper makes a plain container then.
    expect(h.cloneSteps({ ...ok, diskGB: 1 }, catalog, {}, base).fits).toBe(false);
    // The same checks as a plain install guard the copy.
    expect(() => h.cloneSteps({ ...ok, hostname: "a;b" }, catalog, {}, base)).toThrow();
  });

  it("skips installing curl and Docker when the container already has them", () => {
    const fb = catalog.filebrowser.setup;
    expect(fb).toContain("(command -v curl >/dev/null || (apt-get update");
    expect(fb).toContain("(command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh)");
    expect(catalog.immich.setup).toContain("(command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh) && mkdir -p /opt/immich");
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
