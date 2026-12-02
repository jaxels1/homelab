import "server-only";
import type { ConnectionInput, TestResult } from "@/lib/types";
import type { Adapter } from "./adapter";
import { loadConfig } from "./config";
import { HttpError } from "./errors";
import { demoLab } from "./mock/sim";
import { PveClient, normalizeHost, validTokenId } from "./pve/client";
import { realAdapter } from "./pve/real";

/** The adapter for the current mode. */
export async function getAdapter(): Promise<Adapter> {
  const cfg = await loadConfig();
  if (cfg.mode === "proxmox") {
    if (!cfg.proxmox) throw new HttpError(409, "No Proxmox host is set up yet.", "Open Settings and connect a host, or switch to the demo lab.");
    return realAdapter(cfg.proxmox);
  }
  return demoLab();
}

/** Try a connection without saving it. */
export async function testConnection(input: ConnectionInput & { secret: string }): Promise<TestResult> {
  try {
    normalizeHost(input.host);
    if (!validTokenId(input.tokenId))
      return { ok: false, error: "That token ID doesn't look right.", hint: "It has three parts: user@realm!name, such as steroids@pve!dashboard." };
    if (!input.secret.trim()) return { ok: false, error: "Paste the token secret.", hint: "Proxmox shows it once, right after you create the token." };
    const client = new PveClient({ host: input.host, tokenId: input.tokenId, secret: input.secret, insecureTLS: input.insecureTLS });
    // Short timeout on the first call so a wrong address fails in seconds, not twenty.
    const v = await client.request<{ version: string }>("GET", "/version", undefined, 6000);
    const nodes = await client.get<{ node: string }[]>("/nodes");
    // A token with no rights still passes /version. Check that it can see something useful.
    await client.get("/cluster/resources", { type: "vm" });
    return { ok: true, version: v.version, nodes: nodes.map((n) => n.node).sort() };
  } catch (e) {
    if (e instanceof HttpError) return { ok: false, error: e.message, hint: e.hint };
    return { ok: false, error: (e as Error).message };
  }
}
