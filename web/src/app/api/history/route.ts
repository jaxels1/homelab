import { route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { nodeName } from "@/server/validate";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const u = new URL(req.url);
  const tf = u.searchParams.get("tf") === "day" ? "day" : "hour";
  return (await getAdapter()).history(nodeName(u.searchParams.get("node")), tf);
});
