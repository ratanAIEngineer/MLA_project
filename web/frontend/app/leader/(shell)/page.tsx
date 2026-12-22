import type { Metadata } from "next";
import LeaderHome from "@/components/leader/LeaderHome";

export const metadata: Metadata = { title: "Leader dashboard · Election Insight Portal" };

export default function Page() {
  return <LeaderHome />;
}
