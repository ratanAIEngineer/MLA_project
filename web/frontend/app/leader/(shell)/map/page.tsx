import type { Metadata } from "next";
import { Suspense } from "react";
import { LeaderMapPage } from "@/components/leader/LeaderPages";

export const metadata: Metadata = { title: "Constituency map · Leader · Election Insight Portal" };

export default function Page() {
  return <Suspense fallback={null}><LeaderMapPage /></Suspense>;
}
