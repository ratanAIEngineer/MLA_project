import type { Metadata } from "next";
import Leaders from "@/components/admin/Leaders";

export const metadata: Metadata = { title: "Leaders · Super admin · Election Insight Portal" };

export default function Page() {
  return <Leaders />;
}
