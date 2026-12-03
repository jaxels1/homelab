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
  storeKey: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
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

/**
 * An app the helper may set up: one from catalog.json, or an app from the CasaOS store, made from catalog.json's
 * __casaos recipe with the store's folder name filled in. That recipe only downloads from the CasaOS store's fixed
 * address, and the name is checked, so the dashboard still only says which app. Exported for tests.
 */
export function appFor(catalog, appId, storeKey) {
  if (typeof appId !== "string" || appId.startsWith("__")) return undefined;
  if (Object.hasOwn(catalog, appId)) return catalog[appId];
  const tpl = catalog.__casaos;
  if (!tpl || !appId.startsWith("casaos-")) return undefined;
  const key = str(storeKey, RX.storeKey, "The store app");
  need(`casaos-${key.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}`.slice(0, 41) === appId, "That store app doesn't match its name.");
  const fill = (t) => (t ? t.replaceAll("{{STORE_KEY}}", key).replaceAll("{{APP_ID}}", appId) : t);
  return { ...tpl, name: key, setup: fill(tpl.setup), logs: fill(tpl.logs), check: fill(tpl.check), update: fill(tpl.update) };
}

/** Check an install request and turn it into the settings of its container, or refuse. */
function checkInstall(req, catalog, shares) {
  const app = appFor(catalog, str(req.appId, RX.app, "The app"), req.storeKey);
  need(app, "That app isn't in the catalog.");
  const vmid = int(req.vmid, 100, 999999999, "The ID");
  const bridge = str(req.bridge, RX.bridge, "The network");
  let ip = "ip=dhcp";
  if (req.ip) {
    need(RX.cidr.test(req.ip), "Write the address with its size, such as 192.168.1.50/24.");
    ip = `ip=${req.ip}`;
    if (req.gateway) ip += `,gw=${str(req.gateway, RX.ipv4, "The gateway")}`;
  }
  let mp0;
  if (req.share) {
    const sh = shares[str(req.share.name, RX.share, "The shared folder")];
    need(sh, "That shared folder wasn't made here.");
    const mp = req.share.path ?? app.dataPath;
    need(safePath(mp), "Use an absolute path inside the app, such as /media.");
    mp0 = `${sh.hostPath},mp=${mp}`;
  }
  return {
    app,
    vmid,
    ostemplate: str(req.ostemplate, RX.ostemplate, "The template"),
    hostname: str(req.hostname, RX.hostname, "The name"),
    storage: str(req.storage, RX.storage, "The storage"),
    diskGB: int(req.diskGB, 1, 16384, "The disk size"),
    // The settings both ways of making the container share: fresh from Debian, or cloned from the base.
    settings: [
      "--cores", String(int(req.cores, 1, 512, "Cores")),
      "--memory", String(int(req.memoryMB, 128, 4194304, "Memory")),
      "--swap", "512",
      "--onboot", req.onboot ? "1" : "0",
      "--tags", `steroids;app-${req.appId}`,
      "--description", `Installed by the home dashboard: ${app.name}.`,
      "--net0", `name=eth0,bridge=${bridge},${ip}`,
      ...(mp0 ? ["--mp0", mp0] : []),
    ],
  };
}

/** Turn a create request into `pct create` arguments, or refuse. Exported for tests. */
export function createArgs(req, catalog, shares) {
  const c = checkInstall(req, catalog, shares);
  const args = [
    "create", String(c.vmid), c.ostemplate,
    "--hostname", c.hostname,
    "--rootfs", `${c.storage}:${c.diskGB}`,
    "--unprivileged", "1",
    "--features", "nesting=1,keyctl=1",
    ...c.settings,
  ];
  return { vmid: c.vmid, args };
}

/**
 * The same container made by copying the Docker-ready base instead: `pct clone`, then `pct set` for its own
 * settings (a new network card, so a new MAC address), then growing the disk to the size asked for. Exported for tests.
 */
export function cloneSteps(req, catalog, shares, base) {
  const c = checkInstall(req, catalog, shares);
  return {
    vmid: c.vmid,
    clone: ["clone", String(base.vmid), String(c.vmid), "--hostname", c.hostname, "--full", "1", "--storage", c.storage],
    set: ["set", String(c.vmid), ...c.settings],
    resize: c.diskGB > base.diskGB ? ["resize", String(c.vmid), "rootfs", `${c.diskGB}G`] : null,
    fits: c.diskGB >= base.diskGB,
  };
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
    return { managed: s.managed ?? {}, removed: s.removed ?? {}, shares: s.shares ?? {}, base: s.base ?? null };
  } catch {
    return { managed: {}, removed: {}, shares: {}, base: null };
  }
}
function saveState(s) {
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${REGISTRY}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 });
  renameSync(tmp, REGISTRY);
}
// HELPER_CATALOG is for tests; the service never sets it.
const loadCatalog = () => JSON.parse(readFileSync(process.env.HELPER_CATALOG || path.join(HERE, "catalog.json"), "utf8"));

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

// ---------- the Docker-ready base ----------
//
// Installing Docker in every new app container takes minutes and depends on get.docker.com being up. Instead the
// helper builds one container with Docker already in it, turns it into a Proxmox template, and copies it for each
// app. It lives at ID 9000 or above, so it never takes the ID the dashboard picked for the next app.

const BASE_TAG = "steroids-base";
const BASE_GB = 2;
const BASE_MIN_ID = 9000;
/** A month-old base still works, but gets a fresh one in the background so new apps start with current packages. */
const BASE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const BASE_SETUP = [
  "timeout 90 sh -c 'until getent hosts get.docker.com >/dev/null; do sleep 2; done'",
  "apt-get update -qq",
  "apt-get install -y -qq curl ca-certificates",
  "curl -fsSL https://get.docker.com | sh",
  "systemctl enable docker >/dev/null 2>&1",
].join(" && ");
// Whatever must differ between copies: machine ID (DHCP and systemd), SSH host keys, Docker's engine ID, old leases.
const BASE_CLEAN = [
  "apt-get clean",
  "rm -rf /var/lib/apt/lists/* /tmp/* /var/lib/dhcp/*",
  "rm -f /etc/ssh/ssh_host_* /var/lib/docker/engine-id /var/lib/dbus/machine-id",
  "truncate -s 0 /etc/machine-id",
].join("; ");
/** Runs first in each copy: give it its own machine ID and SSH keys. */
const FRESHEN = "[ -s /etc/machine-id ] || systemd-machine-id-setup >/dev/null 2>&1; ls /etc/ssh/ssh_host_*_key >/dev/null 2>&1 || ssh-keygen -A >/dev/null 2>&1; true";

/** Arguments that build the base container. Exported for tests. */
export function baseCreateArgs(vmid, req) {
  return [
    "create", String(vmid), str(req.ostemplate, RX.ostemplate, "The template"),
    "--hostname", "app-base",
    "--rootfs", `${str(req.storage, RX.storage, "The storage")}:${BASE_GB}`,
    "--cores", "2",
    "--memory", "1024",
    "--swap", "512",
    "--unprivileged", "1",
    "--features", "nesting=1,keyctl=1",
    "--net0", `name=eth0,bridge=${str(req.bridge, RX.bridge, "The network")},ip=dhcp`,
    "--tags", BASE_TAG,
    "--description", "Docker-ready starting point the home dashboard copies for each app. Safe to delete: the dashboard makes a new one when it needs it.",
  ];
}

/** The base, if it is still there and still the template the helper made. */
async function currentBase(state) {
  const b = state.base;
  if (!b) return null;
  const cfg = await pvesh(["get", `/nodes/${NODE}/lxc/${b.vmid}/config`]).then(JSON.parse, () => null);
  if (cfg && cfg.template && String(cfg.tags ?? "").split(/[;, ]/).includes(BASE_TAG)) return b;
  const s = loadState();
  s.base = null;
  saveState(s);
  return null;
}

/** IDs of installs in progress, which the base must not take even though they don't exist yet. */
const reserved = new Set();
/** Whether a container or VM with this ID exists on this node (its config file is there). */
const guestExists = (vmid) => existsSync(`/etc/pve/lxc/${vmid}.conf`) || existsSync(`/etc/pve/qemu-server/${vmid}.conf`);

async function freeBaseId(state) {
  const used = new Set(JSON.parse(await pvesh(["get", "/cluster/resources", "--type", "vm"])).map((r) => r.vmid));
  for (const id of Object.keys(state.managed)) used.add(Number(id));
  for (const id of reserved) used.add(id);
  let id = BASE_MIN_ID;
  while (used.has(id)) id++;
  return id;
}

let building = null;

/** Build a new base and make it current, then remove the one it replaces. Only one build runs at a time. */
function buildBase(req, log) {
  building ??= (async () => {
    const state = loadState();
    const vmid = await freeBaseId(state);
    const args = baseCreateArgs(vmid, req);
    log(`Preparing a Docker-ready base (container ${vmid}). This happens once; later installs copy it.`);
    await run("pct", args, (l) => log(`  ${l}`));
    try {
      await run("pct", ["start", String(vmid)], (l) => log(`  ${l}`));
      log("Installing Docker in the base");
      await run("pct", ["exec", String(vmid), "--", ...CLEAN_ENV, "bash", "-c", BASE_SETUP], (l) => log(`  ${l}`));
      await run("pct", ["exec", String(vmid), "--", ...CLEAN_ENV, "bash", "-c", BASE_CLEAN]);
      await run("pct", ["shutdown", String(vmid), "--timeout", "60"]).catch(() => run("pct", ["stop", String(vmid)]));
      await run("pct", ["template", String(vmid)]);
    } catch (e) {
      await run("pct", ["stop", String(vmid)]).catch(() => {});
      await run("pct", ["destroy", String(vmid), "--purge"]).catch(() => {});
      throw e;
    }
    const s = loadState();
    const old = s.base;
    s.base = { vmid, ostemplate: req.ostemplate, storage: req.storage, diskGB: BASE_GB, at: new Date().toISOString() };
    saveState(s);
    if (old && old.vmid !== vmid) await run("pct", ["destroy", String(old.vmid)]).catch(() => {});
    log("The base is ready.");
    return s.base;
  })().finally(() => (building = null));
  return building;
}

const stale = (b, req) => Date.now() - Date.parse(b.at) > BASE_MAX_AGE || (req.ostemplate && b.ostemplate !== req.ostemplate);

function managedOrRefuse(state, vmid) {
  int(vmid, 100, 999999999, "The ID");
  need(state.managed[vmid], "This container wasn't created by the dashboard, so the helper won't change it.");
}

// ---------- verbs ----------

/** The install itself: copy the base (or make a plain container), start it and run the app's setup. */
async function installInto(req, log, catalog, state, vmid, args) {
  const app = appFor(catalog, req.appId, req.storeKey);
  need(app.setup, "That app has nothing to set up in a container.");
  let webPort;
  if (req.webPort !== undefined) webPort = int(req.webPort, 1, 65535, "The web port");
  const password = checkPassword(req.password, app);

  const remember = () => {
    const s = loadState();
    s.managed[vmid] = { appId: req.appId, storeKey: req.storeKey, hostname: req.hostname, webPort, at: new Date().toISOString() };
    saveState(s);
  };
  const removeAgain = async () => {
    await run("pct", ["stop", String(vmid)]).catch(() => {});
    await run("pct", ["destroy", String(vmid), "--purge"]).catch((err) => log(`  Couldn't remove it: ${err.message}`));
    const s = loadState();
    delete s.managed[vmid];
    saveState(s);
  };

  // Copy the Docker-ready base when there is one (or make it now); make a plain Debian container if that fails.
  let cloned = false;
  try {
    let base = await currentBase(state);
    if (!base) base = await buildBase(req, log);
    else if (stale(base, req)) buildBase(req, () => {}).catch((e) => console.error(`helper: refreshing the base failed: ${e.message}`));
    const steps = cloneSteps(req, catalog, state.shares, base);
    if (steps.fits) {
      // Never clean up an ID someone else already uses: only one this copy itself made.
      need(!guestExists(vmid), `ID ${vmid} is taken. Leave it empty to use the next free one.`);
      log(`Copying the Docker-ready base to container ${vmid}`);
      try {
        await run("pct", steps.clone, (l) => log(`  ${l}`));
      } catch (e) {
        if (guestExists(vmid)) {
          await run("pct", ["unlock", String(vmid)]).catch(() => {});
          await run("pct", ["destroy", String(vmid), "--purge"]).catch(() => {});
        }
        throw e;
      }
      remember();
      try {
        await run("pct", steps.set, (l) => log(`  ${l}`));
        if (steps.resize) await run("pct", steps.resize, (l) => log(`  ${l}`));
        cloned = true;
      } catch (e) {
        await removeAgain();
        throw e;
      }
    }
  } catch (e) {
    if (e instanceof Refused) throw e;
    log(`Couldn't use the Docker-ready base (${e.message}). Making a plain container instead.`);
  }
  if (!cloned) {
    log(`Creating container ${vmid}`);
    await run("pct", args, (l) => log(`  ${l}`));
    remember();
  }

  try {
    log(`Starting ${req.hostname}`);
    await run("pct", ["start", String(vmid)], (l) => log(`  ${l}`));
    if (cloned) await run("pct", ["exec", String(vmid), "--", ...CLEAN_ENV, "bash", "-c", FRESHEN]).catch(() => {});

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
    log(cloned ? `Setting up ${app.name}. Docker is already there, so this is mostly downloading the app.` : `Setting up ${app.name}. Installing Docker and pulling the app takes a few minutes.`);
    await run("pct", ["exec", String(vmid), "--", ...CLEAN_ENV, "bash", "-c", script], (l) => log(`  ${l}`));
  } catch (e) {
    // Don't leave a half-made container behind: the next try would trip over its name and ID.
    log(`Setup failed, so removing container ${vmid} again`);
    await removeAgain();
    throw e;
  }
  return { vmid, cloned };
}

// The dashboard's Proxmox user (install.sh makes it). Fixed here so nothing the dashboard sends can change it.
const SCREEN_USER = "dashboard@pve";

/** Pick the sign-in and its form token out of perl's output, ignoring any warnings around them. Exported for tests. */
export function parseScreenAuth(out) {
  const ticket = /^PVE:dashboard@pve:[A-Za-z0-9+/=:._-]{8,2048}$/m.exec(out)?.[0];
  const csrf = /^[0-9A-Fa-f]{8}:[A-Za-z0-9+/=]{8,512}$/m.exec(out)?.[0];
  need(ticket && csrf, "Proxmox didn't hand out a sign-in for the screen.");
  return { ticket, csrf };
}

/** Exported for tests. */
export const ops = {
  async ping() {
    return { node: NODE, version: 1 };
  },

  /** Create an app's container with Docker support (and a shared folder), start it, and run the app's setup. */
  async install(req, log) {
    const catalog = loadCatalog();
    const state = loadState();
    const { vmid, args } = createArgs(req, catalog, state.shares);
    reserved.add(vmid);
    try {
      return await installInto(req, log, catalog, state, vmid, args);
    } finally {
      reserved.delete(vmid);
    }
  },

  /**
   * Make the Docker-ready base ahead of the first install, or replace it when it is a month old or a newer Debian
   * template is in use. Does nothing when the base is current.
   */
  async prepareBase(req, log) {
    baseCreateArgs(BASE_MIN_ID, req); // checks the fields
    const base = await currentBase(loadState());
    if (base && !stale(base, req)) return { vmid: base.vmid, built: false };
    const b = await buildBase(req, log);
    return { vmid: b.vmid, built: true };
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

  /**
   * Put a container the dashboard created back to one of its own backups. Done here because only root may restore a
   * container whose shared folders are host paths. The dashboard stops it first and starts it again afterwards.
   */
  async restore(req, log) {
    const state = loadState();
    managedOrRefuse(state, req.vmid);
    const v = req.vmid;
    // Its own backups only: a vzdump file named for this container, or a backup server snapshot of it.
    str(req.volid, new RegExp(`^[A-Za-z][\\w.-]*:backup/(vzdump-lxc-${v}-[\\w.-]+|ct/${v}/[\\w:.-]+)$`), "The backup");
    const cfg = JSON.parse(await pvesh(["get", `/nodes/${NODE}/lxc/${v}/config`]));
    need(!cfg.template, "Templates aren't restored.");
    const storage = String(cfg.rootfs ?? "").split(":")[0];
    need(RX.storage.test(storage), "Couldn't tell which storage the container lives on.");
    const st = JSON.parse(await pvesh(["get", `/nodes/${NODE}/lxc/${v}/status/current`]));
    need(st.status === "stopped", "Stop the container before restoring it.");
    await run("pct", ["restore", String(v), req.volid, "--force", "1", "--storage", storage], log);
    return { ok: true };
  },

  /**
   * Make a container the dashboard created and later removed again, from one of its backups, with its old ID. Root is
   * needed when it had shared folders (host paths). Only for IDs the helper itself recorded as removed.
   */
  async bringBack(req, log) {
    const state = loadState();
    const v = int(req.vmid, 100, 999999999, "The ID");
    need(state.removed[v], "This container wasn't removed by the dashboard, so the helper won't bring it back.");
    str(req.volid, new RegExp(`^[A-Za-z][\\w.-]*:backup/(vzdump-lxc-${v}-[\\w.-]+|ct/${v}/[\\w:.-]+)$`), "The backup");
    str(req.storage, RX.storage, "The storage");
    const used = JSON.parse(await pvesh(["get", "/cluster/resources", "--type", "vm"])).some((r) => Number(r.vmid) === v);
    need(!used, `ID ${v} is in use again.`);
    await run("pct", ["restore", String(v), req.volid, "--storage", req.storage], log);
    state.managed[v] = state.removed[v];
    delete state.removed[v];
    saveState(state);
    return { ok: true };
  },

  /** The app's own output (docker logs), for the dashboard's Logs panel. */
  async logs(req) {
    const state = loadState();
    managedOrRefuse(state, req.vmid);
    const app = appFor(loadCatalog(), state.managed[req.vmid].appId, state.managed[req.vmid].storeKey);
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
    const app = appFor(loadCatalog(), state.managed[req.vmid].appId, state.managed[req.vmid].storeKey);
    if (!app?.check) return { update: false, unsupported: true };
    const out = await run("pct", ["exec", String(req.vmid), "--", ...CLEAN_ENV, "bash", "-c", app.check], null, { timeoutMs: 10 * 60 * 1000 });
    return { update: /UPDATE\s*$/.test(out.trim()) };
  },

  /** Move an app to the newest version of its image, keeping its data and settings. */
  async updateApp(req, log) {
    const state = loadState();
    managedOrRefuse(state, req.vmid);
    const m = state.managed[req.vmid];
    const app = appFor(loadCatalog(), m.appId, m.storeKey);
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

  /**
   * A Proxmox sign-in for the dashboard's own user (never root), used to show a machine's screen. Proxmox's screen
   * connection doesn't reliably accept API tokens, but it does accept this, like its own web page does. It grants
   * nothing beyond what the dashboard's token already can, and Proxmox expires it after two hours.
   */
  async screenAuth() {
    const out = await run(
      "perl",
      ["-MPVE::AccessControl", "-e", 'my $u = $ARGV[0]; print PVE::AccessControl::assemble_ticket($u), "\\n", PVE::AccessControl::assemble_csrf_prevention_token($u), "\\n";', SCREEN_USER],
      null,
      { timeoutMs: 15000 },
    );
    return parseScreenAuth(out);
  },

  /** Forget a container after the dashboard deleted it, so a later container with the same ID isn't trusted. */
  async forget(req) {
    const state = loadState();
    int(req.vmid, 100, 999999999, "The ID");
    // Keep what it was, so Bring back can make it again from a backup and the helper still knows the app.
    if (state.managed[req.vmid]) state.removed[req.vmid] = { ...state.managed[req.vmid], removedAt: new Date().toISOString() };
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
