import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { guestAction, guestRef } from "@/server/validate";

export const dynamic = "force-dynamic";

export const POST = route(async (req) => {
  const b = await readJson<{ id: string; action: string }>(req);
  return (await getAdapter()).guestAction(guestRef(b.id), guestAction(b.action));
});
