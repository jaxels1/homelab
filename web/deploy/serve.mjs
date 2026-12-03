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
import tls from "node:tls";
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

/* ---------- a machine's screen ---------- */

/**
 * Check a console websocket path: /console-ws/{node}/{qemu|lxc}/{vmid}?port=59xx&vncticket=...
 * Returns the Proxmox path to connect to, or null. Strict so nothing else on Proxmox can be reached this way.
 */
export function consoleTarget(url) {
  let u;
  try {
    u = new URL(url || "", "https://x");
  } catch {
    return null;
  }
  const m = /^\/console-ws\/([A-Za-z0-9][A-Za-z0-9.-]{0,62})\/(qemu|lxc)\/(\d{3,9})$/.exec(u.pathname);
  if (!m) return null;
  const port = u.searchParams.get("port") || "";
  const ticket = u.searchParams.get("vncticket") || "";
  if (!/^59\d\d$/.test(port)) return null;
  if (!/^PVEVNC:[A-Za-z0-9+/=:._-]{8,2048}$/.test(ticket)) return null;
  const [, node, type, vmid] = m;
  return `/api2/json/nodes/${node}/${type}/${vmid}/vncwebsocket?port=${port}&vncticket=${encodeURIComponent(ticket)}`;
}

/** Only a page served by this dashboard may open a console (stops other sites using the sign-in cookie). */
export function sameOrigin(origin, host) {
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function refuse(socket, status, text) {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/** Join the browser's websocket to the machine's screen on Proxmox, signed with the dashboard's token. */
export function upgrade(req, socket, head) {
  socket.on("error", () => socket.destroy());
  const target = consoleTarget(req.url);
  if (!target) return refuse(socket, 404, "Not Found");
  if (!readSession(cookie(req, COOKIE))) return refuse(socket, 401, "Unauthorized");
  if (!sameOrigin(req.headers.origin, req.headers.host)) return refuse(socket, 403, "Forbidden");
  const { PVE_HOST, PVE_TOKEN_ID, PVE_TOKEN_SECRET } = process.env;
  if (!PVE_HOST || !PVE_TOKEN_ID || !PVE_TOKEN_SECRET) return refuse(socket, 503, "Service Unavailable");

  const [host, port = "8006"] = PVE_HOST.split(":");
  const up = tls.connect({ host, port: Number(port), servername: /^[\d.]+$/.test(host) ? undefined : host, rejectUnauthorized: process.env.PVE_INSECURE_TLS !== "true" });
  up.setTimeout(15_000, () => up.destroy());
  up.on("error", () => {
    if (!socket.destroyed) refuse(socket, 502, "Bad Gateway");
    up.destroy();
  });
  up.on("secureConnect", () => {
    up.setTimeout(0);
    const lines = [
      `GET ${target} HTTP/1.1`,
      `Host: ${PVE_HOST}`,
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Key: ${req.headers["sec-websocket-key"] || ""}`,
      `Sec-WebSocket-Version: ${req.headers["sec-websocket-version"] || "13"}`,
      `Authorization: PVEAPIToken=${PVE_TOKEN_ID}=${PVE_TOKEN_SECRET}`,
    ];
    const proto = req.headers["sec-websocket-protocol"];
    if (proto && /^[A-Za-z0-9, ._-]+$/.test(proto)) lines.push(`Sec-WebSocket-Protocol: ${proto}`);
    up.write(lines.join("\r\n") + "\r\n\r\n");
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  socket.on("close", () => up.destroy());
  up.on("close", () => socket.destroy());
}

function main() {
  if (SECRET.length < 32) {
    console.error("STEROIDS_AUTH_SECRET is missing or too short. Run install.sh again.");
    process.exit(1);
  }
  const certs = { cert: readFileSync(path.join(TLS_DIR, "cert.pem")), key: readFileSync(path.join(TLS_DIR, "key.pem")), minVersion: "TLSv1.2" };

  const app = fork(path.join(here, "app", "server.js"), [], {
    // STEROIDS_FRONTDOOR tells the app that machine screens can be shown inside the dashboard.
    env: { ...process.env, PORT: String(APP_PORT), HOSTNAME: "127.0.0.1", NODE_ENV: "production", STEROIDS_FRONTDOOR: "1" },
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

  const server = https.createServer(certs, handler);
  server.on("upgrade", upgrade);
  server.headersTimeout = 30_000;
  server.listen(PORT, () => console.log(`Dashboard listening on https://0.0.0.0:${PORT}`));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();