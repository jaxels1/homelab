import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Dashboard sign-in sessions, for installs on the Proxmox node (deploy/serve.mjs checks the same cookie
 * before any request reaches the app). Off unless STEROIDS_AUTH_SECRET is set, so a copy on your own PC
 * behaves as before. Format: base64url(JSON {u, exp}) + "." + base64url(HMAC-SHA256).
 * Keep in step with deploy/serve.mjs.
 */

export const SESSION_COOKIE = "pvd_session";
export const SESSION_DAYS = 7;

export const authSecret = () => process.env.STEROIDS_AUTH_SECRET || "";
export const authEnabled = () => authSecret().length >= 32;

const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest("base64url");

export function makeSession(user: string, secret = authSecret(), now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ u: user, exp: Math.floor(now / 1000) + SESSION_DAYS * 86400 })).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

/** The user name, or null when the cookie is missing, forged or expired. */
export function readSession(value: string | undefined, secret = authSecret(), now = Date.now()): string | null {
  if (!value || !secret) return null;
  const [body, mac] = value.split(".");
  if (!body || !mac) return null;
  const want = Buffer.from(sign(body, secret));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const { u, exp } = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { u?: unknown; exp?: unknown };
    if (typeof u !== "string" || typeof exp !== "number" || exp * 1000 < now) return null;
    return u;
  } catch {
    return null;
  }
}
