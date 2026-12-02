import type { Metadata } from "next";
import { Suspense } from "react";
import { AppStore } from "@/components/appstore";

export const metadata: Metadata = { title: "App store" };

export default function AppsPage() {
  return (
    <Suspense>
      <AppStore />
    </Suspense>
  );
}
