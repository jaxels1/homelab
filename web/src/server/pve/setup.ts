import "server-only";
import https from "node:https";
import os from "node:os";
import tls from "node:tls";
import { DASHBOARD_PRIVS, DASHBOARD_ROLE, DASHBOARD_TOKEN, DASHBOARD_USER, type FoundHost } from "@/lib/access";
import { BRAND } from "@/lib/brand";
import { HttpError } from "../errors";
import { explain, normalizeHost } from "./client";

/* ---------- finding Proxmox on the local network ---------- */

const PORT = 8006;
/** Virtual and VPN adapters that would only find this computer's own VMs or waste time. */
const SKIP_IFACE = /vethernet|docker|veth|virtualbox|vmware|vbox|wsl|hyper-v|tailscale|zerotier|utun|loopback/i;

const ipToInt = (ip: string) => ip.split(".").reduce((n, p) => (n << 8) + Number(p), 0) >>> 0;
const intToIp = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");

/** Every address worth knocking on: this machine first, then each real LAN. Big subnets shrink to the /24 we're in. */
export function candidateAddresses(ifaces = os.networkInterfaces()): string[] {
  const out = new Set<string>(["127.0.0.1"]);
  for (const [name, addrs] of Object.entries(ifaces)) {
    if (SKIP_IFACE.test(name)) continue;
    for (const a of addrs ?? []) {
      if (a.family !== "IPv4" || a.internal || a.address.startsWith("169.254.")) continue;
      const prefix = Number(a.cidr?.split("/")[1] ?? 24);
      if (!Number.isFinite(prefix) || prefix > 30) continue;
      const bits = prefix < 22 ? 24 : prefix;
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      const net = ipToInt(a.address) & mask;
      const size = 2 ** (32 - bits);
      for (let i = 1; i < size - 1; i++) out.add(intToIp((net + i) >>> 0));
    }
  }
  return [...out];
}

/** Knock on port 8006 over TLS and read the start of the page. Resolves null for anything that isn't Proxmox. */
function probe(ip: string, connectMs = 800): Promise<FoundHost | null> {
  return new Promise((resolve) => {
    let done = false;
    let body = "";
    let fingerprint = "";
    let selfSigned = true;
    let cn = "";
    const finish = (v: FoundHost | null) => {
      if (done) return;
      done = true;
      clearTimeout(hard);
      sock.destroy();
      resolve(v);
    };
    const hard = setTimeout(() => finish(null), connectMs + 2500);
    const sock = tls.connect({ host: ip, port: PORT, rejectUnauthorized: false, servername: undefined, timeout: connectMs });
    sock.once("timeout", () => {
      if (!fingerprint) finish(null);
    });
    sock.once("error", () => finish(null));
    sock.once("secureConnect", () => {
      sock.setTimeout(0);
      const cert = sock.getPeerCertificate();
      fingerprint = cert?.fingerprint256 ?? "";
      selfSigned = !sock.authorized;
      cn = typeof cert?.subject?.CN === "string" ? cert.subject.CN : "";
      sock.write(`GET / HTTP/1.1\r\nHost: ${ip}:${PORT}\r\nUser-Agent: ${BRAND.name}-setup\r\nConnection: close\r\n\r\n`);
    });
    sock.on("data", (c: Buffer) => {
      body += c.toString("utf8");
      if (body.length > 65536 || /<\/title>/i.test(body)) check();
    });
    sock.once("end", () => check());
    const check = () => {
      if (!/Proxmox Virtual Environment/i.test(body)) return finish(null);
      const title = /<title>\s*([^<]*?)\s*-\s*Proxmox Virtual Environment\s*<\/title>/i.exec(body)?.[1];
      const name = title || cn.split(".")[0] || undefined;
      finish({ host: ip === "127.0.0.1" ? `localhost:${PORT}` : `${ip}:${PORT}`, name, fingerprint, selfSigned });
    };
  });
}

/** Scan the local network for Proxmox web interfaces. Takes a few seconds on a /24, up to about ten on a /22. */
export async function discover(addresses = candidateAddresses(), concurrency = 128): Promise<FoundHost[]> {
  const found: FoundHost[] = [];
  let next = 0;
  const worker = async () => {
    while (next < addresses.length) {
      const ip = addresses[next++];
      const r = await probe(ip);
      if (r) found.push(r);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, addresses.length) }, worker));
  // The same host can answer on localhost and its LAN address; keep the LAN one.
  const byPrint = new Map<string, FoundHost>();
  for (const f of found) {
    const seen = byPrint.get(f.fingerprint);
    if (!seen || seen.host.startsWith("localhost")) byPrint.set(f.fingerprint, f);
  }
  return [...byPrint.values()].sort((a, b) => ipToInt(a.host.split(":")[0].replace("localhost", "127.0.0.1")) - ipToInt(b.host.split(":")[0].replace("localhost", "127.0.0.1")));
}

/* ---------- making the token from a one-time login ---------- */

type Params = Record<string, string | number | undefined>;

export interface Session {
  origin: URL;
  agent: https.Agent;
  ticket?: string;
  csrf?: string;
}

export function call<T>(s: Session, method: "GET" | "POST" | "PUT", path: string, params?: Params, timeoutMs = 12000): Promise<T> {
  const url = new URL(`/api2/json${path}`, s.origin);
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined) q.set(k, String(v));
  let body: string | undefined;
  if (method === "GET") q.forEach((v, k) => url.searchParams.set(k, v));
  else body = q.toString();
  return new Promise<T>((resolve, reject) => {
    const req = https.request(
      url,
      {
        method,
        agent: s.agent,
        headers: {
          Accept: "application/json",
          ...(s.ticket ? { Cookie: `PVEAuthCookie=${encodeURIComponent(s.ticket)}` } : {}),
          ...(s.csrf && method !== "GET" ? { CSRFPreventionToken: s.csrf } : {}),
          ...(body !== undefined ? { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          let json: { data?: unknown; errors?: Record<string, string> } | null = null;
          try {
            json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            /* plain-text error */
          }
          if (status >= 200 && status < 300) return resolve((json?.data ?? null) as T);
          const reason = (res.statusMessage || "").trim();
          const detail = json?.errors ? Object.values(json.errors).join("; ") : "";
          reject(Object.assign(new Error([reason, detail].filter(Boolean).join(". ") || `HTTP ${status}`), { status }));
        });
      },
    );
    const deadline = setTimeout(() => req.destroy(Object.assign(new Error("timeout"), { code: "TIMEOUT" })), timeoutMs);
    req.on("close", () => clearTimeout(deadline));
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/** Compare the certificate against the one seen during the scan, before any password is sent. */
function checkFingerprint(origin: URL, expected: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host: origin.hostname, port: Number(origin.port || 443), rejectUnauthorized: false, timeout: 6000 }, () => {
      const got = sock.getPeerCertificate()?.fingerprint256 ?? "";
      sock.destroy();
      if (got.toUpperCase() === expected.toUpperCase()) resolve();
      else reject(new HttpError(409, `${origin.host} is showing a different certificate than when it was found.`, "Scan again. If it keeps changing, something on your network may be in the way, so set up the token by hand instead."));
    });
    sock.once("timeout", () => sock.destroy(Object.assign(new Error("timeout"), { code: "TIMEOUT" })));
    sock.once("error", (e) => reject(explain(e, origin.host)));
  });
}

export interface AutoSetupInput {
  host: string;
  username: string;
  password: string;
  otp?: string;
  fingerprint?: string;
  insecureTLS: boolean;
}

export type AutoSetupResult = { needOtp: true } | { needOtp: false; tokenId: string; secret: string; host: string };

const status = (e: unknown) => (e as { status?: number }).status ?? 0;

/**
 * Log in with a user name and password (plus an app code when the account has two-factor on).
 * Fills in the session's ticket. Returns false when Proxmox wants a code that wasn't given.
 */
export async function login(s: Session, username: string, password: string, otp?: string): Promise<boolean> {
  let r: { ticket: string; CSRFPreventionToken: string; NeedTFA?: number; username?: string };
  try {
    r = await call(s, "POST", "/access/ticket", { username, password }, 8000);
  } catch (e) {
    if (status(e) === 401) throw new HttpError(401, "Proxmox didn't accept that user name and password.", "Use the same login as the Proxmox web interface, with its realm, as in root@pam.");
    throw explain(e, s.origin.host);
  }
  if (r.NeedTFA) {
    const code = otp?.replace(/\s+/g, "");
    if (!code) return false;
    try {
      r = await call(s, "POST", "/access/ticket", { username, "tfa-challenge": r.ticket, password: `totp:${code}` }, 8000);
    } catch (e) {
      if (status(e) === 401) throw new HttpError(401, "That code didn't work.", "Use the current six-digit code from your authenticator app. Only app codes (TOTP) work here.");
      throw explain(e, s.origin.host);
    }
  }
  s.ticket = r.ticket;
  s.csrf = r.CSRFPreventionToken;
  return true;
}

/**
 * Log in once with an admin account, create (or reuse) the dashboard's user and role, and make a fresh token.
 * The password is used for the login only. It's never stored, logged or returned.
 */
export async function autoSetup(input: AutoSetupInput): Promise<AutoSetupResult> {
  const origin = normalizeHost(input.host);
  if (origin.protocol !== "https:") throw new HttpError(400, "Automatic setup needs https.", "Proxmox serves https on port 8006.");
  let username = input.username.trim() || "root@pam";
  if (!username.includes("@")) username += "@pam";
  if (!input.password) throw new HttpError(400, "Enter the password for that account.");
  if (input.fingerprint && input.insecureTLS) await checkFingerprint(origin, input.fingerprint);

  const s: Session = { origin, agent: new https.Agent({ keepAlive: true, maxSockets: 4, rejectUnauthorized: !input.insecureTLS }) };
  try {
    // 1. Log in.
    if (!(await login(s, username, input.password, input.otp))) return { needOtp: true };

    // 2. Role, user and permission, created once and reused after that.
    const privs = DASHBOARD_PRIVS.join(",");
    const roles = await call<{ roleid: string }[]>(s, "GET", "/access/roles");
    if (roles.some((r) => r.roleid === DASHBOARD_ROLE)) await call(s, "PUT", `/access/roles/${DASHBOARD_ROLE}`, { privs });
    else await call(s, "POST", "/access/roles", { roleid: DASHBOARD_ROLE, privs });
    const users = await call<{ userid: string }[]>(s, "GET", "/access/users");
    if (!users.some((u) => u.userid === DASHBOARD_USER)) await call(s, "POST", "/access/users", { userid: DASHBOARD_USER, comment: `${BRAND.name} dashboard` });
    await call(s, "PUT", "/access/acl", { path: "/", users: DASHBOARD_USER, roles: DASHBOARD_ROLE });

    // 3. A new token. Older ones stay valid so other copies of the dashboard keep working.
    const tokens = await call<{ tokenid: string }[]>(s, "GET", `/access/users/${encodeURIComponent(DASHBOARD_USER)}/token`);
    const taken = new Set(tokens.map((t) => t.tokenid));
    let name = DASHBOARD_TOKEN;
    for (let i = 2; taken.has(name); i++) name = `${DASHBOARD_TOKEN}${i}`;
    const made = await call<{ "full-tokenid": string; value: string }>(s, "POST", `/access/users/${encodeURIComponent(DASHBOARD_USER)}/token/${name}`, {
      privsep: 0,
      comment: `Made by ${BRAND.name} setup on ${new Date().toISOString().slice(0, 10)}`,
    });
    return { needOtp: false, tokenId: made["full-tokenid"], secret: made.value, host: origin.host };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (status(e) === 403)
      throw new HttpError(403, "That account isn't allowed to create users and tokens.", "Use root@pam, or an account with the Administrator role on /.");
    if (status(e)) throw new HttpError(502, `Proxmox refused a setup step: ${(e as Error).message}.`, "Nothing was saved here. You can set up the token by hand instead.");
    throw explain(e, origin.host);
  } finally {
    s.agent.destroy();
  }
}
