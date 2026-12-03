import { badRequest } from "@/server/errors";
import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";

export const dynamic = "force-dynamic";

/** Machines that were removed but still have backups. */
export const GET = route(async () => (await getAdapter()).removedMachines());

/** Make a removed machine again from one of its backups. The adapter only accepts a backup of a removed machine. */
export const POST = route(async (req) => {
  const b = await readJson<{ volid: string }>(req);
  if (typeof b.volid !== "string" || b.volid.length > 300 || !/^[A-Za-z][A-Za-z0-9._-]{0,63}:[A-Za-z0-9._:/-]+$/.test(b.volid) || b.volid.includes(".."))
    throw badRequest("Pick a backup to bring back.");
  return (await getAdapter()).bringBack(b.volid);
});
