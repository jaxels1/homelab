import { redirect } from "next/navigation";
import { Shell } from "@/components/shell";
import { loadConfig, publicStatus } from "@/server/config";

export const dynamic = "force-dynamic";

export default async function ShellLayout({ children }: LayoutProps<"/">) {
  const cfg = await loadConfig();
  if (!cfg.onboarded) redirect("/onboarding");
  return <Shell status={publicStatus(cfg)}>{children}</Shell>;
}
