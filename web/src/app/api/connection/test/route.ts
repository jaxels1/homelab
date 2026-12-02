import { loadConfig } from "@/server/config";
import { readJson, route } from "@/server/http";
import { testConnection } from "@/server/index";

export const dynamic = "force-dynamic";

/** Test a connection without saving it. An empty secret reuses the saved one. */
export const POST = route(async (req) => {
  const b = await readJson<{ host?: string; tokenId?: string; secret?: string; insecureTLS?: boolean }>(req);
  const cfg = await loadConfig();
  return testConnection({
    host: (b.host ?? cfg.proxmox?.host ?? "").trim(),
    tokenId: (b.tokenId ?? cfg.proxmox?.tokenId ?? "").trim(),
    secret: (b.secret?.trim() || cfg.proxmox?.secret || "").trim(),
    insecureTLS: b.insecureTLS ?? cfg.proxmox?.insecureTLS ?? true,
  });
});
