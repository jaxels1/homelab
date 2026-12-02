import type { Metadata } from "next";
import { Storage } from "@/components/storage";

export const metadata: Metadata = { title: "Storage" };

export default function StoragePage() {
  return <Storage />;
}
