// Build the dashboard and install it on a Proxmox node over SSH.
//
//   npm run deploy -- 192.168.1.10          build, copy and install (asks for the node's root password once)
//   npm run deploy -- 192.168.1.10 --skip-build
//   npm run deploy -- --bundle-only         just write dist/pve-dashboard.tgz to copy over yourself
//
// On the node the bundle is unpacked to /tmp and deploy/install.sh does the rest.

import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const host = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--version");
const bundleOnly = flag("--bundle-only");

if (!host && !bundleOnly) {
  console.log("Usage: npm run deploy -- <node address> [--skip-build]\n       npm run deploy -- --bundle-only");
  process.exit(1);
}
if (host && !/^[A-Za-z0-9.:\-\[\]]+$/.test(host)) {
  console.error("That address has characters an address can't have.");
  process.exit(1);
}

// npm run undeploy -- <node> [--purge]: remove the dashboard from the node again.
if (flag("--uninstall")) {
  console.log(`Removing the dashboard from ${host}. Enter the node's root password if asked.`);
  const cmd = `bash /opt/pve-dashboard/uninstall.sh${flag("--purge") ? " --purge" : ""}`;
  const un = spawn("ssh", ["-o", "StrictHostKeyChecking=accept-new", `root@${host}`, cmd], { stdio: "inherit" });
  un.on("exit", (code) => {
    console.log(code === 0 ? "\nRemoved. Your apps and containers are untouched." : `\nThe uninstall stopped (ssh exit ${code}).`);
    process.exit(code ?? 1);
  });
} else main();

async function main() {
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
if (!flag("--skip-build")) {
  console.log("Building…");
  execFileSync(npm, ["run", "build"], { cwd: web, stdio: "inherit", shell: process.platform === "win32" });
}

const standalone = path.join(web, ".next", "standalone");
if (!existsSync(path.join(standalone, "server.js"))) {
  console.error("No standalone build found. Run without --skip-build.");
  process.exit(1);
}

// ---------- assemble ----------
const out = path.join(web, "dist");
const stage = path.join(out, "pve-dashboard");
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(standalone, path.join(stage, "app"), { recursive: true, dereference: true });
cpSync(path.join(web, ".next", "static"), path.join(stage, "app", ".next", "static"), { recursive: true });
if (existsSync(path.join(web, "public"))) cpSync(path.join(web, "public"), path.join(stage, "app", "public"), { recursive: true });

// Never ship this computer's secrets or data: .env files, the config with the token, or demo state.
for (const name of readdirSync(path.join(stage, "app"))) {
  if (/^\.env/.test(name) || /^\.data/.test(name) || name === "dist") rmSync(path.join(stage, "app", name), { recursive: true, force: true });
}

// Shell scripts must have Unix line endings whatever git did to them.
for (const f of ["install.sh", "uninstall.sh", "prestart.sh", "serve.mjs", "helper.mjs", "get.sh"]) {
  const text = readFileSync(path.join(web, "deploy", f), "utf8").replace(/\r\n/g, "\n");
  writeFileSync(path.join(stage, f), text);
}

// The role's permissions, straight from the source so the node and the app agree.
const access = readFileSync(path.join(web, "src", "lib", "access.ts"), "utf8");
const block = /DASHBOARD_PRIVS = \[([\s\S]*?)\]/.exec(access)?.[1] ?? "";
const privs = [...block.matchAll(/"([A-Za-z.]+)"/g)].map((m) => m[1]);
if (privs.length < 5) throw new Error("Couldn't read DASHBOARD_PRIVS from src/lib/access.ts.");
writeFileSync(path.join(stage, "privs.txt"), privs.join(",") + "\n");

// Which release this is, so the dashboard can tell when a newer one is out. "dev" for builds deployed from a PC.
const version = args.find((a, i) => args[i - 1] === "--version") ?? "dev";
writeFileSync(path.join(stage, "version.txt"), version + "\n");

// What the root helper may run inside each app's container. Node strips the TypeScript types itself.
const { helperCatalog } = await import(pathToFileURL(path.join(web, "src", "lib", "catalog.ts")).href);
writeFileSync(path.join(stage, "catalog.json"), JSON.stringify(helperCatalog(), null, 1));

// A last check that nothing secret slipped in.
const leaks = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = path.join(d, n);
    if (statSync(p).isDirectory()) {
      if (n === "node_modules") continue;
      walk(p);
    } else if (/^\.env|^config\.json$/.test(n)) leaks.push(path.relative(stage, p));
  }
};
walk(stage);
if (leaks.length) {
  console.error(`Refusing to ship these files: ${leaks.join(", ")}`);
  process.exit(1);
}

const tgz = path.join(out, "pve-dashboard.tgz");
rmSync(tgz, { force: true });
// On Windows use its own tar: Git Bash's GNU tar reads "C:\..." as a remote host.
const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
execFileSync(tar, ["-czf", tgz, "-C", stage, "."], { stdio: "inherit" });
console.log(`Bundle: ${path.relative(web, tgz)} (${(statSync(tgz).size / 1048576).toFixed(1)} MB)`);

if (bundleOnly) {
  console.log("Copy it to the node, then as root: mkdir -p /tmp/pvd && tar -xzf pve-dashboard.tgz -C /tmp/pvd && bash /tmp/pvd/install.sh");
  process.exit(0);
}

// ---------- install over ssh ----------
// One connection: the bundle goes in on stdin, so the root password is asked for once.
console.log(`\nInstalling on ${host}. Enter the node's root password if asked.`);
const remote = "set -e; d=/tmp/pve-dashboard-install; rm -rf $d; mkdir -p $d; tar -xzf - -C $d; bash $d/install.sh; rm -rf $d";
const ssh = spawn("ssh", ["-o", "StrictHostKeyChecking=accept-new", `root@${host}`, remote], { stdio: [openSync(tgz, "r"), "inherit", "inherit"] });
ssh.on("exit", (code) => {
  if (code === 0) console.log(`\nInstalled. Open https://${host.replace(/:\d+$/, "")}:8443`);
  else console.error(`\nThe install stopped (ssh exit ${code}). The messages above say why.`);
  process.exit(code ?? 1);
});
}
