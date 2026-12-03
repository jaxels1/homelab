import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DASHBOARD_PRIVS } from "@/lib/access";
import { makeSession, readSession } from "./session";

vi.mock("server-only", () => ({}));

const SECRET = "x".repeat(40);
// The front door on the node is plain JS; import it the way node would.
const serve = (await import("../../deploy/serve.mjs")) as {
  readSession: (v: string | undefined, s?: string, now?: number) => string | null;
  gate: (p: string, c: string | undefined, s?: string) => "pass" | "401" | "login";
};

describe("sign-in sessions", () => {
  it("round-trips and the node's front door accepts the same cookie", () => {
    const c = makeSession("root@pam", SECRET);
    expect(readSession(c, SECRET)).toBe("root@pam");
    expect(serve.readSession(c, SECRET)).toBe("root@pam");
  });

  it("rejects forged, tampered and expired cookies", () => {
    const c = makeSession("root@pam", SECRET);
    expect(readSession(c, "y".repeat(40))).toBeNull();
    const [body, mac] = c.split(".");
    const other = Buffer.from(JSON.stringify({ u: "root@pam", exp: 9e9 })).toString("base64url");
    expect(readSession(`${other}.${mac}`, SECRET)).toBeNull();
    expect(serve.readSession(`${body}.${mac.slice(0, -2)}AA`, SECRET)).toBeNull();
    const old = makeSession("root@pam", SECRET, Date.now() - 8 * 86400_000);
    expect(readSession(old, SECRET)).toBeNull();
    expect(serve.readSession(old, SECRET)).toBeNull();
  });

  it("lets only the sign-in page and static files through without a session", () => {
    expect(serve.gate("/login", undefined, SECRET)).toBe("pass");
    expect(serve.gate("/api/session", undefined, SECRET)).toBe("pass");
    expect(serve.gate("/_next/static/chunks/a.js", undefined, SECRET)).toBe("pass");
    expect(serve.gate("/", undefined, SECRET)).toBe("login");
    expect(serve.gate("/api/overview", undefined, SECRET)).toBe("401");
    expect(serve.gate("/api/sessionx", undefined, SECRET)).toBe("401");
    expect(serve.gate("/loginx", undefined, SECRET)).toBe("login");
    expect(serve.gate("/api/overview", makeSession("root@pam", SECRET), SECRET)).toBe("pass");
  });
});

describe("CPU power modes", () => {
  it("switches every core and reads it back", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "cpufreq-"));
    for (const p of ["policy0", "policy1"]) {
      mkdirSync(path.join(dir, p));
      writeFileSync(path.join(dir, p, "scaling_available_governors"), "performance powersave\n");
      writeFileSync(path.join(dir, p, "scaling_governor"), "powersave\n");
      writeFileSync(path.join(dir, p, "energy_performance_preference"), "balance_power\n");
    }
    vi.stubEnv("STEROIDS_CPUFREQ_DIR", dir);
    vi.stubEnv("STEROIDS_DATA_DIR", dir);
    vi.resetModules();
    const power = await import("./pve/power");
    expect(await power.available()).toBe(true);
    expect(await power.current()).toBe("quiet");
    await power.set("performance");
    expect(await power.current()).toBe("performance");
    expect(readFileSync(path.join(dir, "policy1", "energy_performance_preference"), "utf8")).toBe("performance");
    expect(readFileSync(path.join(dir, "power-mode"), "utf8")).toBe("performance");
    await power.set("quiet");
    expect(readFileSync(path.join(dir, "policy0", "scaling_governor"), "utf8")).toBe("powersave");
    vi.unstubAllEnvs();
  });

  it("only treats loopback as this machine", async () => {
    const { isLocalHost, quietGovernor } = await import("./pve/power");
    expect(isLocalHost("127.0.0.1:8006")).toBe(true);
    expect(isLocalHost("https://localhost:8006")).toBe(true);
    expect(isLocalHost("192.168.68.53:8006")).toBe(false);
    expect(quietGovernor(["performance", "schedutil"])).toBe("schedutil");
    expect(quietGovernor(["performance"])).toBeNull();
  });
});

describe("app setup inside a Debian container", () => {
  it("runs the image with Docker and survives being pasted into a root shell", async () => {
    const { CATALOG, CATALOG_BY_ID, dockerSetup } = await import("@/lib/catalog");
    const fb = dockerSetup(CATALOG_BY_ID.filebrowser, 8080);
    expect(fb).toContain("get.docker.com | sh");
    expect(fb).toContain("-p 8080:80 ");
    expect(fb).toContain("-v /srv:/srv");
    expect(fb).toMatch(/docker\.io\/filebrowser\/filebrowser:latest$/);
    expect(dockerSetup(CATALOG_BY_ID["minecraft-bedrock"])).toContain("-p 19132:19132/udp -e EULA=TRUE");
    for (const a of CATALOG.filter((x) => x.kind === "oci")) expect(dockerSetup(a), a.id).not.toMatch(/[$"`\\]/);
  });
});

describe("dashboard role", () => {
  it("can download app images (Proxmox checks Sys.AccessNetwork for that)", () => {
    expect(DASHBOARD_PRIVS).toContain("Sys.AccessNetwork");
  });
});
