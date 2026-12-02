import { badRequest } from "@/server/errors";
import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { guestRef } from "@/server/validate";

export const dynamic = "force-dynamic";

/** Set or clear the address an app's launcher tile opens. */
export const POST = route(async (req) => {
  const b = await readJson<{ id: string; url: string | null }>(req);
  const url = b.url ? b.url.trim() : null;
  if (url && (url.length > 500 || !/^https?:\/\/[^\s]+$/i.test(url))) throw badRequest("Use a full address that starts with http:// or https://.");
  await (await getAdapter()).setLauncher(guestRef(b.id), url);
  return { ok: true };
});
