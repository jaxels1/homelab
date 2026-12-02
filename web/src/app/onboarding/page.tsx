import type { Metadata } from "next";
import { Onboarding } from "@/components/onboarding";
import { loadConfig, publicStatus } from "@/server/config";

export const metadata: Metadata = { title: "Setup" };
export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const cfg = await loadConfig();
  return <Onboarding status={publicStatus(cfg)} />;
}
