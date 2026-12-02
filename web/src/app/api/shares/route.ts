import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { nodeName, str } from "@/server/validate";

export const dynamic = "force-dynamic";

export const POST = route(async (req) => {
  const b = await readJson<{ name: string; pool: string; node: string }>(req);
  return (await getAdapter()).createShare(str(b.name, "Name", 32), str(b.pool, "Pool", 64), nodeName(b.node));
});
