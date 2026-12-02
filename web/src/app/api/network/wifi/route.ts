import { readJson, route } from "@/server/http";
import { getAdapter } from "@/server/index";
import { nodeName, str } from "@/server/validate";

export const dynamic = "force-dynamic";

/** Scan for Wi-Fi networks near a node. */
export const GET = route(async (req) => (await getAdapter()).wifiScan(nodeName(new URL(req.url).searchParams.get("node"))));

/** Join a Wi-Fi network. The password goes straight to the host and is never stored here. */
export const POST = route(async (req) => {
  const b = await readJson<{ node: string; ssid: string; password?: string }>(req);
  await new Promise((r) => setTimeout(r, 1200));
  return (await getAdapter()).wifiConnect(nodeName(b.node), str(b.ssid, "Network", 64), typeof b.password === "string" ? b.password : "");
});
