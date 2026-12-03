// The dashboard's root helper. Runs as root, next to the dashboard on the Proxmox node, and does the few things
// Proxmox only lets root do: create app containers with Docker support (keyctl), attach shared folders (bind mounts)
// and run an app's setup inside its container (pct exec).
//
// It is deliberately narrow:
// - It listens on a Unix socket only the pve-dashboard group can open.
// - Requests are typed verbs with strictly checked fields. Nothing is run through a shell on the host.
// - What runs inside a container comes from catalog.json next to this file, which is owned by root. The dashboard
//   only says which app.
// - It only touches containers it created itself (registry in /var/lib/pve-dashboard-helper), and shared folders
//   only under paths it made.
//
// Protocol: one JSON request per connection, {"op": "...", ...}. Replies are JSON lines: {"log": "..."} while
// working, then {"ok": true, ...} or {"error": "..."}.

import { spawn } from "node:child_process";
import { chmodSync, chownSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOCK_DIR = process.env.RUNTIME_DIRECTORY || "/run/pve-dashboard-helper";
const SOCK = path.join(SOCK_DIR, "helper.sock");
const STATE_DIR = process.env.STATE_DIRECTORY || "/var/lib/pve-dashboard-helper";
const REGISTRY = path.join(STATE_DIR, "managed.json");
const NODE = os.hostname().split(".")[0];
// Where the dashboard's own updates come from. Fixed here so nothing the dashboard sends can change it.
const RELEASES = "https://github.com/jaxels1/homelab/releases/latest/download";
// Commands inside containers get a plain language setting: the node's en_US.UTF-8 isn't installed there, and apt
// and perl print a page of warnings about it.
const CLEAN_ENV = ["env", "LANG=C.UTF-8", "LC_ALL=C.UTF-8", "DEBIAN_FRONTEND=noninteractive"];
// Unprivileged containers map root inside to 100000 on the host.
const CT_ROOT_UID = 100000;

// ---------- checks ----------

export const RX = {
  app: /^[a-z0-9][a-z0-9-]{0,40}$/,
  hostname: /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/,
  storage: /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/,
  ostemplate: /^[A-Za-z][A-Za-z0-9_.-]{0,63}:vztmpl\/[A-Za-z0-9_.+-]{1,200}\.tar\.(zst|gz|xz)$/,
  bridge: /^[A-Za-z][A-Za-z0-9_.-]{0,15}$/,
  cidr: /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/,
  ipv4: /^(\d{1,3}\.){3}\d{1,3}$/,
  share: /^[a-z0-9][a-z0-9_-]{0,31}$/,
  mountPath: /^\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/,
};

class Refused extends Error {}
const need = (ok, msg) => {
  if (!ok) throw new Refused(msg);
};
const int = (v, lo, hi, what) => {
  need(Number.isInteger(v) && v >= lo && v <= hi, `${what} must be a whole number from ${lo} to ${hi}.`);
  return v;
};
const str = (v, rx, what) => {
  need(typeof v === "string" && rx.test(v), `${what} isn't valid.`);
  return v;
};
const safePath = (p) => typeof p === "string" && RX.mountPath.test(p) && !p.split("/").includes("..");

/** Turn a create request into `pct create` arguments, or refuse. Exported for tests. */
export function createArgs(req, catalog, shares) {
  const app = catalog[str(req.appId, RX.app, "The app")];
  need(app, "That app isn't in the catalog.");
  const vmid = int(req.vmid, 100, 999999999, "The ID");
  const args = [
    "create",
    String(vmid),
    str(req.ostemplate, RX.ostemplate, "The template"),
    "--hostname", str(req.hostname, RX.hostname, "The name"),
    "--rootfs", `${str(req.storage, RX.storage, "The storage")}:${int(req.diskGB, 1, 16384, "The disk size")}`,
    "--cores", String(int(req.cores, 1, 512, "Cores")),
    "--memory", String(int(req.memoryMB, 128, 4194304, "Memory")),
    "--swap", "512",
    "--unprivileged", "1",
    "--features", "nesting=1,keyctl=1",
    "--onboot", req.onboot ? "1" : "0",
    "--tags", `steroids;app-${req.appId}`,
    "--description", `Installed by the home dashboard: ${app.name}.`,
  ];
  const bridge = str(req.bridge, RX.bridge, "The network");
  let ip = "ip=dhcp";
  if (req.ip) {
    need(RX.cidr.test(req.ip), "Write the address with its size, such as 192.168.1.50/24.");
    ip = `ip=${req.ip}`;
    if (req.gateway) ip += `,gw=${str(req.gateway, RX.ipv4, "The gateway")}`;
  }
  args.push("--net0", `name=eth0,bridge=${bridge},${ip}`);
  if (req.share) {
    const sh = shares[str(req.share.name, RX.share, "The shared folder")];
    need(sh, "That shared folder wasn't made here.");
    const mp = req.share.path ?? app.dataPath;
    need(safePath(mp), "Use an absolute path inside the app, such as /media.");
    args.push("--mp0", `${sh.hostPath},mp=${mp}`);
  }
  return { vmid, args };
}

/** A chosen password, or undefined for none. Plain printable text, no line breaks. Exported for tests. */
export function checkPassword(pw, app) {
  if (pw === undefined || pw === null || pw === "") return undefined;
  need(app.setupWithPassword, "This app can't take a password during install.");
  need(typeof pw === "string" && pw.length >= (app.passwordMin ?? 8) && pw.length <= 128, `The password needs at least ${app.passwordMin ?? 8} characters.`);
  need(/^[\x20-\x7e]+$/.test(pw), "Use only letters, numbers, spaces and keyboard symbols.");
  return pw;
}

// ---------- state ----------

function loadState() {
  try {
    const s = JSON.parse(readFileSync(REGISTRY, "utf8"));
    return { managed: s.managed ?? {}, shares: s.shares ?? {} };
  } catch {
    return { managed: {}, shares: {} };
  }
}
function saveState(s) {
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${REGISTRY}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 });
  renameSync(tmp, REGISTRY);
}
const loadCatalog = () => JSON.parse(readFileSync(path.join(HERE, "catalog.json"), "utf8"));

// ---------- running things ----------

/** Run a program (never a shell) and stream its output lines to `log`. */
function run(cmd, args, log, { timeoutMs = 20 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], shell: false });
    let tail = "";
    const out = [];
    const feed = (b) => {
      tail += b.toString();
      const lines = tail.split(/\r?\n/);
      tail = lines.pop() ?? "";
      for (const l of lines) {
        out.push(l);
        if (log && l.trim()) log(l);
      }
    };
    p.stdout.on("data", feed);
    p.stderr.on("data", feed);
    const t = setTimeout(() => p.kill("SIGTERM"), timeoutMs);
    p.on("error", (e) => {
      clearTimeout(t);
      reject(e);
    });
    p.on("close", (code) => {
      clearTimeout(t);
      if (tail.trim()) {
        out.push(tail);
        if (log) log(tail);
      }
      if (code === 0) resolve(out.join("\n"));
      else reject(new Error(`${cmd} ${args[0]} failed (exit ${code}): ${out.slice(-3).join(" ").trim()}`));
    });
  });
}

const pvesh = (args, log) => run("pvesh", [...args, "--output-format", "json"], log);

function managedOrRefuse(state, vmid) {
  int(vmid, 100, 999999999, "The ID");
  need(state.managed[vmid], "This container wasn't created by the dashboard, so the helper won't change it.");
}

// ---------- verbs ----------

const ops = {
  async ping() {
    return { node: NODE, version: 1 };
  },

  /** Create an app's container with Docker support (and a shared folder), start it, and run the app's setup. */
  async install(req, log) {
    const catalog = loadCatalog();
    const state = loadState();
    const { vmid, args } = createArgs(req, catalog, state.shares);
    const app = catalog[req.appId];
    need(app.setup, "That app has nothing to set up in a container.");
    let webPort;
    if (req.webPort !== undefined) webPort = int(req.webPort, 1, 65535, "The web port");
    const password = checkPassword(req.password, app);

    log(`Creating container ${vmid}`);
    await run("pct", args, (l) => log(`  ${l}`));
    state.managed[vmid] = { appId: req.appId, hostname: req.hostname, webPort, at: new Date().toISOString() };
    saveState(state);

    try {
      log(`Starting ${req.hostname}`);
      await run("pct", ["start", String(vmid)], (l) => log(`  ${l}`));

      const script = (password ? app.setupWithPassword : app.setup).replaceAll("{{WEB_PORT}}", String(webPort ?? app.webPort ?? 80));
      if (password) {
        // The password travels as a file the setup reads and deletes, never as part of a command line.
        const tmp = path.join(STATE_DIR, `pw-${vmid}`);
        writeFileSync(tmp, password, { mode: 0o600 });
        try {
          await run("pct", ["push", String(vmid), tmp, "/root/.app-password", "--perms", "0600"]);
        } finally {
          rmSync(tmp, { force: true });
        }
        log("Your password will be set during setup.");
      }
      log(`Setting up ${app.name}. Installing Docker and pulling the app takes a few minutes.`);
      await run("pct", ["exec", String(vmid), "--", ...CLEAN_ENV, "bash", "-c", script], (l) => log(`  ${l}`));
    } catch (e) {
      // Don't leave a half-made container behind: the next try would trip over its name and ID.
      log(`Setup failed, so removing container ${vmid} again`);
      await run("pct", ["stop", String(vmid)]).catch(() => {});
      await run("pct", ["destroy", String(vmid), "--purge"]).catch((err) => log(`  Couldn't remove it: ${err.message}`));
      const s = loadState();
      delete s.managed[vmid];
      saveState(s);
      throw e;
    }
    return { vmid };
  },

  /** Make a shared folder on a storage and hand it to the containers' root user. */
  async makeShare(req, log) {
    const name = str(req.name, RX.share, "The name");
    const storageId = str(req.storage, RX.storage, "The storage");
    const st = JSON.parse(await pvesh(["get", `/storage/${storageId}`]));
    const state = loadState();
    need(!state.shares[name], `There's already a shared folder called ${name}.`);
    let hostPath;
    if (st.type === "zfspool") {
      const pool = st.pool ?? storageId;
      need(/^[A-Za-z0-9_.\/-]+$/.test(pool), "That pool name isn't one the helper understands.");
      log(`Creating dataset ${pool}/${name}`);
      await run("zfs", ["create", `${pool}/${name}`], log);
      hostPath = (await run("zfs", ["get", "-H", "-o", "value", "mountpoint", `${pool}/${name}`])).trim();
    } else {
      need(typeof st.path === "string" && st.path.startsWith("/"), `${storageId} is block storage, so it can't hold a shared folder.`);
      const base = path.join(st.path, "shares");
      hostPath = path.join(base, name);
      log(`Creating ${hostPath}`);
      mkdirSync(hostPath, { recursive: true });
    }
    need(safePath(hostPath) && existsSync(hostPath), "The folder couldn't be made.");
    chownSync(hostPath, CT_ROOT_UID, CT_ROOT_UID);
    chmodSync(hostPath, 0o775);
    state.shares[name] = { hostPath, storage: storageId };
    saveState(state);
    return { hostPath };
  },

  /** Attach a shared folder to a container the dashboard created. */
  async attachShare(req, log) {
    const state = loadState();
    managedOrRefuse(state, req.vmid);
    const sh = state.shares[str(req.name, RX.share, "The shared folder")];
    need(sh, "That shared folder wasn't made by the helper.");
    need(safePath(req.path), "Use an absolute path inside the app, such as /media.");
    const cfg = JSON.parse(await pvesh(["get", `/nodes/${NODE}/lxc/${req.vmid}/config`]));
    let i = 0;
    while (cfg[`mp${i}`] !== undefined) i++;
    need(i < 256, "That container has no free mount points left.");
    await run("pct", ["set", String(req.vmid), `-mp${i}`, `${sh.hostPath},mp=${req.path}`], log);
    return { slot: i };
  },

  /** The app's own output (docker logs), for the dashboard's Logs panel. */
  async logs(req) {
    const state = loadState();
    managedOrRefuse(state, req.vmid);
    const app = loadCatalog()[state.managed[req.vmid].appId];
    need(app?.logs, "This app has no logs to show.");
    const out = await run("pct", ["exec", String(req.vmid), "--", ...CLEAN_ENV, "bash", "-c", app.logs], null, { timeoutMs: 30000 });
    return { text: out.slice(-200_000) };
  },

  /** The containers the helper created, for update checks. */
  async managed() {
    const state = loadState();
    return { apps: Object.entries(state.managed).map(([vmid, m]) => ({ vmid: Number(vmid), appId: m.appId, hostname: m.hostname })) };
  },

  /** Whether a newer version of an app is out. Downloads it if so, which makes the update itself quick. */
  async checkApp(req) {
    const state = loadState();
    managedOrRefuse(state, req.vmid);
    const app = loadCatalog()[state.managed[req.vmid].appId];
    if (!app?.check) return { update: false, unsupported: true };
    const out = await run("pct", ["exec", String(req.vmid), "--", ...CLEAN_ENV, "bash", "-c", app.check], null, { timeoutMs: 10 * 60 * 1000 });
    return { update: /UPDATE\s*$/.test(out.trim()) };
  },

  /** Move an app to the newest version of its image, keeping its data and settings. */
  async updateApp(req, log) {
    const state = loadState();
    managedOrRefuse(state, req.vmid);
    const m = state.managed[req.vmid];
    const app = loadCatalog()[m.appId];
    need(app?.update, "This app can't be updated from the dashboard.");
    const script = app.update.replaceAll("{{WEB_PORT}}", String(m.webPort ?? app.webPort ?? 80));
    log(`Updating ${app.name}`);
    await run("pct", ["exec", String(req.vmid), "--", ...CLEAN_ENV, "bash", "-c", script], (l) => log(`  ${l}`));
    return {};
  },

  /**
   * Update the dashboard itself from the project's own GitHub releases. Runs as a separate systemd job, because the
   * installer restarts this helper and the dashboard.
   */
  async selfUpdate(_req, log) {
    log("Downloading and installing the new version. The dashboard restarts when it's done.");
    await run("systemd-run", ["--unit", `pve-dashboard-update-${Date.now()}`, "--collect", "--quiet", "bash", "-c", `curl -fsSL ${RELEASES}/install.sh | bash`]);
    return {};
  },

  /** Forget a container after the dashboard deleted it, so a later container with the same ID isn't trusted. */
  async forget(req) {
    const state = loadState();
    int(req.vmid, 100, 999999999, "The ID");
    delete state.managed[req.vmid];
    saveState(state);
    return {};
  },
};

// ---------- server ----------

function serve() {
  mkdirSync(SOCK_DIR, { recursive: true });
  rmSync(SOCK, { force: true });
  const server = net.createServer((sock) => {
    let buf = "";
    let started = false;
    const send = (o) => sock.writable && sock.write(JSON.stringify(o) + "\n");
    sock.setTimeout(30 * 60 * 1000, () => sock.destroy());
    sock.on("error", () => {});
    sock.on("data", async (b) => {
      if (started) return;
      buf += b.toString();
      if (buf.length > 64 * 1024) return sock.destroy();
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      started = true;
      let req;
      try {
        req = JSON.parse(buf.slice(0, nl));
      } catch {
        send({ error: "That request wasn't JSON." });
        return sock.end();
      }
      const fn = Object.hasOwn(ops, req?.op) ? ops[req.op] : null;
      if (!fn) {
        send({ error: "Unknown request." });
        return sock.end();
      }
      console.log(`helper: ${req.op}${req.vmid ? ` ${req.vmid}` : ""}${req.appId ? ` ${req.appId}` : ""}`);
      try {
        const res = await fn(req, (l) => send({ log: String(l).slice(0, 2000) }));
        send({ ok: true, ...res });
      } catch (e) {
        console.error(`helper: ${req.op} failed: ${e.message}`);
        send({ error: e instanceof Refused ? e.message : `It didn't work: ${e.message}` });
      }
      sock.end();
    });
  });
  server.listen(SOCK, () => {
    // Only root and the dashboard's group may connect.
    chmodSync(SOCK, 0o660);
    const gid = Number(process.env.HELPER_GID ?? process.getgid());
    chownSync(SOCK, 0, gid);
    console.log(`helper: listening on ${SOCK}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) serve();
