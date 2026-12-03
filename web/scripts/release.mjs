// Build the install bundle and publish it as a GitHub release, so a node can install with one paste:
//   npm run release -- v0.2.0
// Uploads pve-dashboard.tgz, its .sha256 and the one-paste install.sh (deploy/get.sh). Needs the gh CLI, signed in.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tag = process.argv[2];
if (!tag || !/^v\d+\.\d+\.\d+$/.test(tag)) {
  console.log("Usage: npm run release -- v1.2.3");
  process.exit(1);
}

execFileSync(process.execPath, [path.join(web, "scripts", "deploy.mjs"), "--bundle-only", "--version", tag], { cwd: web, stdio: "inherit" });

const dist = path.join(web, "dist");
const tgz = path.join(dist, "pve-dashboard.tgz");
const sum = createHash("sha256").update(readFileSync(tgz)).digest("hex");
writeFileSync(`${tgz}.sha256`, `${sum}  pve-dashboard.tgz\n`);
const get = path.join(dist, "install.sh");
writeFileSync(get, readFileSync(path.join(web, "deploy", "get.sh"), "utf8").replace(/\r\n/g, "\n"));

execFileSync(
  "gh",
  ["release", "create", tag, tgz, `${tgz}.sha256`, get, "--title", tag, "--notes", "Install from the Proxmox shell:\n\n```\nbash -c \"$(curl -fsSL https://github.com/jaxels1/homelab/releases/latest/download/install.sh)\"\n```"],
  { cwd: web, stdio: "inherit" },
);
console.log(`Released ${tag}.`);
