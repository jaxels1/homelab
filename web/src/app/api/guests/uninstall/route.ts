import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { guestRef } from "@/server/validate";

export const dynamic = "force-dynamic";

/** Stop and delete an app the app store installed. */
export const POST = route(async (req) => {
  const b = await readJson<{ id: string }>(req);
  await (await getAdapter()).uninstall(guestRef(b.id));
  return { ok: true };
});
