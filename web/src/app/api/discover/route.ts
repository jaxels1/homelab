import { demoPinned } from "@/server/config";
import { HttpError } from "@/server/errors";
import { route } from "@/server/http";
import { discover } from "@/server/pve/setup";

export const dynamic = "force-dynamic";

/** Look for Proxmox web interfaces on this server's local networks. */
export const GET = route(async () => {
  if (demoPinned()) throw new HttpError(409, "This server is pinned to the demo lab.");
  const t = Date.now();
  const found = await discover();
  return { found, tookMs: Date.now() - t };
});
