import type { Metadata } from "next";
import Overview from "@/components/admin/Overview";

export const metadata: Metadata = { title: "Overview · Super admin · Election Insight Portal" };

export default function AdminOverviewPage() {
  return <Overview />;
}
