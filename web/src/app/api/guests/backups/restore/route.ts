import { badRequest } from "@/server/errors";
import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { guestRef } from "@/server/validate";

export const dynamic = "force-dynamic";

/** Put a machine back to one of its backups. The adapter only accepts a backup from that machine's own list. */
export const POST = route(async (req) => {
  const b = await readJson<{ id: string; volid: string }>(req);
  if (typeof b.volid !== "string" || b.volid.length > 300 || !/^[A-Za-z][A-Za-z0-9._-]{0,63}:[A-Za-z0-9._:/-]+$/.test(b.volid) || b.volid.includes(".."))
    throw badRequest("Pick a backup to go back to.");
  return (await getAdapter()).restoreBackup(guestRef(b.id), b.volid);
});
