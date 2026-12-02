// Runs a second dev server pinned to the demo lab, with its own settings folder,
// so it never touches a real host even when .env.local holds PVE_* credentials.
import { spawn } from "node:child_process";
import path from "node:path";

const port = process.argv[2] ?? "3100";
const child = spawn(process.platform === "win32" ? "npx.cmd" : "npx", ["next", "dev", "--port", port], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, STEROIDS_MODE: "demo", STEROIDS_DATA_DIR: path.resolve(".data-demo") },
});
child.on("exit", (code) => process.exit(code ?? 0));
