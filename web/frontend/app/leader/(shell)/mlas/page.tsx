import type { Metadata } from "next";
import { Suspense } from "react";
import { LeaderMlas } from "@/components/leader/LeaderPages";

export const metadata: Metadata = { title: "MLA reports · Leader · Election Insight Portal" };

export default function Page() {
  return <Suspense fallback={null}><LeaderMlas /></Suspense>;
}
