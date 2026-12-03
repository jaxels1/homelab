import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { guestRef } from "@/server/validate";

export const dynamic = "force-dynamic";

/** A one-time pass to show a machine's screen inside the dashboard. */
export const POST = route(async (req) => {
  const b = await readJson<{ id: string }>(req);
  return (await getAdapter()).consoleTicket(guestRef(b.id));
});
