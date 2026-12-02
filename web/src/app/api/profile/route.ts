import { badRequest } from "@/server/errors";
import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";

export const dynamic = "force-dynamic";

export const POST = route(async (req) => {
  const b = await readJson<{ profile: string }>(req);
  if (b.profile !== "quiet" && b.profile !== "performance") throw badRequest("Profile must be quiet or performance.");
  await (await getAdapter()).setProfile(b.profile);
  return { profile: b.profile };
});
