import type { Metadata } from "next";
import { Screen } from "@/components/screen";

export const metadata: Metadata = { title: "Screen" };
export const dynamic = "force-dynamic";

export default async function ScreenPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await searchParams;
  return <Screen key={String(id)} id={typeof id === "string" ? id : ""} />;
}
