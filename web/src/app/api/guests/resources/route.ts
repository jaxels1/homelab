import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { guestRef, int } from "@/server/validate";

export const dynamic = "force-dynamic";

export const POST = route(async (req) => {
  const b = await readJson<{ id: string; cores: number; memoryMB: number }>(req);
  return (await getAdapter()).setResources(guestRef(b.id), int(b.cores, "Cores"), int(b.memoryMB, "Memory"));
});
