import { loadConfig, publicStatus } from "@/server/config";
import { route } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = route(async () => publicStatus(await loadConfig()));
