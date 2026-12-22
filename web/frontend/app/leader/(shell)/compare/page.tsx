import type { Metadata } from "next";
import { Suspense } from "react";
import { LeaderCompare } from "@/components/leader/LeaderPages";

export const metadata: Metadata = { title: "Compare MLAs · Leader · Election Insight Portal" };

export default function Page() {
  return <Suspense fallback={null}><LeaderCompare /></Suspense>;
}
