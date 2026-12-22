import type { Metadata } from "next";
import States from "@/components/admin/States";

export const metadata: Metadata = { title: "States · Super admin · Election Insight Portal" };

export default function Page() {
  return <States />;
}
