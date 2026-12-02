import { Suspense } from "react";
import { Home } from "@/components/home";
import { loadConfig } from "@/server/config";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const cfg = await loadConfig();
  return (
    <Suspense>
      <Home prefs={cfg.prefs} />
    </Suspense>
  );
}
