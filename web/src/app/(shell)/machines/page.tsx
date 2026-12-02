import type { Metadata } from "next";
import { Machines } from "@/components/machines";

export const metadata: Metadata = { title: "Machines" };

export default function MachinesPage() {
  return <Machines />;
}
