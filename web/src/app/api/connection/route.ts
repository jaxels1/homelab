import type { Mode } from "@/lib/types";
import { demoPinned, isEnvLocked, loadConfig, publicStatus, saveConfig } from "@/server/config";
import { HttpError, badRequest } from "@/server/errors";
import { readJson, route } from "@/server/http";
import { testConnection } from "@/server/index";
import { normalizeHost } from "@/server/pve/client";

export const dynamic = "force-dynamic";

interface Body {
  mode: Mode;
  host?: string;
  tokenId?: string;
  secret?: string;
  insecureTLS?: boolean;
}

/** Switch between the demo lab and a Proxmox host. A host is tested before it's saved. */
export const PUT = route(async (req) => {
  const b = await readJson<Body>(req);
  if (b.mode !== "demo" && b.mode !== "proxmox") throw badRequest("Mode must be demo or proxmox.");
  const cfg = await loadConfig();
  if (demoPinned() && b.mode === "proxmox") throw new HttpError(409, "This server is pinned to the demo lab with STEROIDS_MODE=demo.", "Remove that variable and restart to connect a host.");
  if (isEnvLocked() && b.mode === "proxmox" && b.host) throw new HttpError(409, "The connection is set by environment variables on the server, so it can't be changed here.");

  if (b.mode === "proxmox" && !isEnvLocked()) {
    const host = (b.host ?? cfg.proxmox?.host ?? "").trim();
    const tokenId = (b.tokenId ?? cfg.proxmox?.tokenId ?? "").trim();
    const secret = (b.secret?.trim() || cfg.proxmox?.secret || "").trim();
    const insecureTLS = b.insecureTLS ?? cfg.proxmox?.insecureTLS ?? true;
    const result = await testConnection({ host, tokenId, secret, insecureTLS });
    if (!result.ok) throw new HttpError(400, result.error ?? "Couldn't connect.", result.hint);
    const saved = await saveConfig((c) => {
      c.mode = "proxmox";
      c.proxmox = { host: normalizeHost(host).host, tokenId, secret, insecureTLS };
    });
    return { status: publicStatus(saved), test: result };
  }
  const saved = await saveConfig((c) => {
    c.mode = b.mode;
  });
  return { status: publicStatus(saved) };
});
