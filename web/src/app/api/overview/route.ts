import { route } from "@/server/http";
import { getAdapter } from "@/server/index";

export const dynamic = "force-dynamic";

export const GET = route(async () => (await getAdapter()).overview());
