import { route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { guestRef } from "@/server/validate";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => (await getAdapter()).guestLogs(guestRef(new URL(req.url).searchParams.get("id"))));
