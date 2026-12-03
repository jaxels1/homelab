import https from "node:https";
import { cookies } from "next/headers";
import { loadConfig } from "@/server/config";
import { HttpError, badRequest } from "@/server/errors";
import { readJson, route } from "@/server/http";
import { normalizeHost } from "@/server/pve/client";
import { call, login, type Session } from "@/server/pve/setup";
import { SESSION_COOKIE, SESSION_DAYS, authEnabled, makeSession, readSession } from "@/server/session";

export const dynamic = "force-dynamic";

/** What an account needs on / to use the dashboard: see the machines and run them. */
const NEEDS = ["Sys.Audit", "VM.PowerMgmt"];

/** Failed sign-ins per address, so the password can't be guessed at speed. */
const fails: Map<string, { n: number; at: number }> = ((globalThis as unknown as { __pvdFails?: Map<string, { n: number; at: number }> }).__pvdFails ??= new Map());
const WINDOW = 10 * 60 * 1000;
const LIMIT = 8;

function clientIp(req: Request) {
  // deploy/serve.mjs sets this; the app itself only listens on 127.0.0.1.
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
}

function cookieHeader(value: string, maxAge: number, secure: boolean) {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export const GET = route(async () => {
  if (!authEnabled()) return { auth: false };
  const user = readSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!user) throw new HttpError(401, "Signed out.");
  return { auth: true, user };
});

interface Body {
  username?: string;
  password?: string;
  otp?: string;
}

export const POST = route(async (req) => {
  if (!authEnabled()) throw new HttpError(409, "Sign-in is off on this server.");
  const ip = clientIp(req);
  const f = fails.get(ip);
  if (f && Date.now() - f.at < WINDOW && f.n >= LIMIT) throw new HttpError(429, "Too many tries.", "Wait ten minutes, then try again.");

  const b = await readJson<Body>(req);
  let username = (b.username ?? "").trim() || "root@pam";
  if (!username.includes("@")) username += "@pam";
  if (!b.password) throw badRequest("Enter your password.");

  const cfg = await loadConfig();
  if (!cfg.proxmox) throw new HttpError(409, "This dashboard isn't connected to Proxmox.");
  const s: Session = { origin: normalizeHost(cfg.proxmox.host), agent: new https.Agent({ rejectUnauthorized: !cfg.proxmox.insecureTLS }) };
  try {
    let ok: boolean;
    try {
      ok = await login(s, username, b.password, b.otp);
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) {
        const prev = fails.get(ip);
        // Forget old entries so a flood of addresses can't grow this without end.
        if (fails.size > 500) for (const [k, v] of fails) if (Date.now() - v.at > WINDOW) fails.delete(k);
        while (fails.size > 2000) fails.delete(fails.keys().next().value!);
        fails.set(ip,{ n: prev && Date.now() - prev.at < WINDOW ? prev.n + 1 : 1, at: Date.now() });
      }
      throw e;
    }
    if (!ok) return { needOtp: true };
    const perms = await call<Record<string, Record<string, number>>>(s, "GET", "/access/permissions", { path: "/" });
    const mine = perms?.["/"] ?? {};
    if (!NEEDS.every((p) => mine[p])) throw new HttpError(403, `${username} can't run machines on this host.`, "Sign in with root@pam, or give this account a role with Sys.Audit and VM.PowerMgmt on /.");
    fails.delete(ip);
    const secure = req.headers.get("x-forwarded-proto") === "https";
    return Response.json({ user: username }, { headers: { "Set-Cookie": cookieHeader(makeSession(username), SESSION_DAYS * 86400, secure), "Cache-Control": "no-store" } });
  } finally {
    s.agent.destroy();
  }
});

export const DELETE = route(async (req) => {
  const secure = req.headers.get("x-forwarded-proto") === "https";
  return Response.json({ ok: true }, { headers: { "Set-Cookie": cookieHeader("", 0, secure), "Cache-Control": "no-store" } });
});
