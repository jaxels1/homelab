import { badRequest } from "@/server/errors";
import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { guestRef } from "@/server/validate";

export const dynamic = "force-dynamic";

/** A machine's saved copies, and the pools a new one can go to. */
export const GET = route(async (req) => (await getAdapter()).backups(guestRef(new URL(req.url).searchParams.get("id"))));

/** Back a machine up now. */
export const POST = route(async (req) => {
  const b = await readJson<{ id: string; storage: string }>(req);
  // A Proxmox storage id: letters, digits, dot, dash, underscore.
  if (typeof b.storage !== "string" || !/^[A-Za-z][A-Za-z0-9._-]{0,63}$/.test(b.storage)) throw badRequest("Pick where to keep the backup.");
  return (await getAdapter()).backupNow(guestRef(b.id), b.storage);
});

/** Add a machine to the dashboard's nightly backup job, or take it out. */
export const PUT = route(async (req) => {
  const b = await readJson<{ id: string; on: boolean; storage: string }>(req);
  if (typeof b.on !== "boolean") throw badRequest("Say whether nightly backups should be on.");
  if (typeof b.storage !== "string" || !/^[A-Za-z][A-Za-z0-9._-]{0,63}$/.test(b.storage)) throw badRequest("Pick where to keep the backups.");
  return (await getAdapter()).setNightly(guestRef(b.id), b.on, b.storage);
});
