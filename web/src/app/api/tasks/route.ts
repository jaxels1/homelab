import { route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { str } from "@/server/validate";

export const dynamic = "force-dynamic";

/** One task's status and the log lines after `since`. */
export const GET = route(async (req) => {
  const u = new URL(req.url);
  const since = Math.max(0, Number(u.searchParams.get("since") ?? 0) || 0);
  return (await getAdapter()).task(str(u.searchParams.get("id"), "Task", 300), since);
});
