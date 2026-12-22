import type { Metadata } from "next";
import { SettingsPanel } from "@/components/admin/States";

export const metadata: Metadata = { title: "Settings · Super admin · Election Insight Portal" };

export default function Page() {
  return <SettingsPanel />;
}
