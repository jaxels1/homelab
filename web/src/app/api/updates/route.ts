import { badRequest } from "@/server/errors";
import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";

export const dynamic = "force-dynamic";

/** What can be updated, from the last check. */
export const GET = route(async () => (await getAdapter()).updates());

/** { check: true } looks again now; { ids: [...] } installs those updates as one task. */
export const POST = route(async (req) => {
  const b = await readJson<{ check?: boolean; ids?: unknown }>(req);
  const a = await getAdapter();
  if (b.check) return a.checkUpdates();
  if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 50 || !b.ids.every((i) => typeof i === "string" && i.length <= 100)) {
    throw badRequest("Pick at least one thing to update.");
  }
  return a.applyUpdates(b.ids as string[]);
});
