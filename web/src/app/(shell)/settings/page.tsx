import type { Metadata } from "next";
import { Settings } from "@/components/settings";
import { loadConfig } from "@/server/config";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const cfg = await loadConfig();
  return <Settings prefs={cfg.prefs} />;
}
