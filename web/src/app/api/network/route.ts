import { route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { nodeName } from "@/server/validate";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const n = new URL(req.url).searchParams.get("node");
  return (await getAdapter()).network(n ? nodeName(n) : undefined);
});
