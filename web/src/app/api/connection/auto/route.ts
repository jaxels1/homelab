import { demoPinned, isEnvLocked, publicStatus, saveConfig } from "@/server/config";
import { HttpError, badRequest } from "@/server/errors";
import { readJson, route } from "@/server/http";
import { testConnection } from "@/server/index";
import { autoSetup } from "@/server/pve/setup";

export const dynamic = "force-dynamic";

interface Body {
  host?: string;
  username?: string;
  password?: string;
  otp?: string;
  fingerprint?: string;
  insecureTLS?: boolean;
}

/**
 * Sign in to Proxmox once, make the dashboard's own limited token, test it and connect.
 * The password only lives for the length of this request.
 */
export const POST = route(async (req) => {
  if (demoPinned()) throw new HttpError(409, "This server is pinned to the demo lab with STEROIDS_MODE=demo.");
  if (isEnvLocked()) throw new HttpError(409, "The connection is set by environment variables on the server, so it can't be changed here.");
  const b = await readJson<Body>(req);
  if (!b.host?.trim()) throw badRequest("Pick or enter your Proxmox host first.");
  const insecureTLS = b.insecureTLS ?? true;
  const r = await autoSetup({ host: b.host, username: b.username ?? "root@pam", password: b.password ?? "", otp: b.otp, fingerprint: b.fingerprint, insecureTLS });
  if (r.needOtp) return { needOtp: true };
  const test = await testConnection({ host: r.host, tokenId: r.tokenId, secret: r.secret, insecureTLS });
  if (!test.ok) throw new HttpError(502, `The token was made, but testing it failed: ${test.error}`, test.hint);
  const saved = await saveConfig((c) => {
    c.mode = "proxmox";
    c.proxmox = { host: r.host, tokenId: r.tokenId, secret: r.secret, insecureTLS };
  });
  return { status: publicStatus(saved), test, tokenId: r.tokenId };
});
