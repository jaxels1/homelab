import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { guestRef, str } from "@/server/validate";

export const dynamic = "force-dynamic";

export const POST = route(async (req) => {
  const b = await readJson<{ share: string; id: string; path: string }>(req);
  return (await getAdapter()).attachShare(str(b.share, "Shared folder", 120), guestRef(b.id), str(b.path, "Path", 200));
});
