// Front door for the dashboard when it's installed on a Proxmox node.
// - Serves HTTPS with the node's own certificate (the same one the Proxmox web interface on 8006 uses).
// - Lets nothing through without a sign-in, except the sign-in page and the files it needs.
// - Runs the Next.js server on 127.0.0.1 and passes requests to it.
// The session format must match web/src/server/session.ts.

import { fork } from "node:child_process";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.DASHBOARD_PORT || 8443);
const APP_PORT = Number(process.env.APP_PORT || 3077);
const SECRET = process.env.STEROIDS_AUTH_SECRET || "";
const TLS_DIR = process.env.RUNTIME_DIRECTORY || process.env.TLS_DIR || "/run/pve-dashboard";
const COOKIE = "pvd_session";


/** Exactly like readSession in session.ts. */
export function readSession(value, secret = SECRET, now = Date.now()) {
  if (!value || !secret) return null;
  const [body, mac] = value.split(".");
  if (!body || !mac) return null;
  const want = Buffer.from(createHmac("sha256", secret).update(body).digest("base64url"));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const { u, exp } = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof u !== "string" || typeof exp !== "number" || exp * 1000 < now) return null;
    return u;
  } catch {
    return null;
  }
}

function cookie(req, name) {
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

/** Reachable without signing in: the sign-in page, its API, and static files (which hold nothing private). */
export function isPublic(pathname) {
  return (
    pathname === "/login" ||
    pathname === "/api/session" ||
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/_next/image") ||
    /^\/(icon|favicon|apple-icon)[^/]*$/.test(pathname) ||
    pathname === "/manifest.webmanifest"
  );
}

/* ---------- the front door ---------- */

function pass(req, res) {
  const headers = { ...req.headers };
  headers["x-forwarded-for"] = req.socket.remoteAddress || "";
  headers["x-forwarded-proto"] = "https";
  headers["x-forwarded-host"] = req.headers.host || "";
  const up = http.request({ host: "127.0.0.1", port: APP_PORT, method: req.method, path: req.url, headers }, (r) => {
    res.writeHead(r.statusCode || 502, r.statusMessage, r.headers);
    r.pipe(res);
  });
  up.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("The dashboard is starting. Reload in a few seconds.");
  });
  req.pipe(up);
}

/** Decide what happens to a request: pass it on, or send the browser to sign in. */
export function gate(pathname, rawCookie, secret = SECRET) {
  if (isPublic(pathname) || readSession(rawCookie, secret)) return "pass";
  return pathname.startsWith("/api/") ? "401" : "login";
}

function handler(req, res) {
  let pathname = "/";
  try {
    pathname = new URL(req.url || "/", "https://x").pathname;
  } catch {
    res.writeHead(400).end();
    return;
  }
  const g = gate(pathname, cookie(req, COOKIE));
  if (g === "pass") return pass(req, res);
  if (g === "401") {
    res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ error: "Sign in first.", hint: "Your session ended. Reload the page to sign in again." }));
    return;
  }
  res.writeHead(303, { Location: `/login?next=${encodeURIComponent(req.url || "/")}`, "Cache-Control": "no-store" });
  res.end();
}

function main() {
  if (SECRET.length < 32) {
    console.error("STEROIDS_AUTH_SECRET is missing or too short. Run install.sh again.");
    process.exit(1);
  }
  const tls = { cert: readFileSync(path.join(TLS_DIR, "cert.pem")), key: readFileSync(path.join(TLS_DIR, "key.pem")), minVersion: "TLSv1.2" };

  const app = fork(path.join(here, "app", "server.js"), [], {
    env: { ...process.env, PORT: String(APP_PORT), HOSTNAME: "127.0.0.1", NODE_ENV: "production" },
    stdio: "inherit",
  });
  app.on("exit", (code, sig) => {
    console.error(`The app server stopped (${sig || code}).`);
    process.exit(1);
  });
  for (const s of ["SIGTERM", "SIGINT"])
    process.on(s, () => {
      app.kill(s);
      process.exit(0);
    });

  const server = https.createServer(tls, handler);
  server.headersTimeout = 30_000;
  server.listen(PORT, () => console.log(`Dashboard listening on https://0.0.0.0:${PORT}`));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();