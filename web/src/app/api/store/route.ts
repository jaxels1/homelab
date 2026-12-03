import { route } from "@/server/http";
import { storeApps } from "@/server/store/casaos";

export const dynamic = "force-dynamic";

/** Apps from the CasaOS app store, for the app store screen. */
export const GET = route(async () => storeApps());
