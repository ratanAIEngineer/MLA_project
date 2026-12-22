import type { Metadata } from "next";
import { Suspense } from "react";
import { LeaderSettings } from "@/components/leader/LeaderPages";

export const metadata: Metadata = { title: "Settings · Leader · Election Insight Portal" };

export default function Page() {
  return <Suspense fallback={null}><LeaderSettings /></Suspense>;
}
