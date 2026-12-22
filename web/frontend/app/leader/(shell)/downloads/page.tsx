import type { Metadata } from "next";
import { Suspense } from "react";
import { LeaderDownloads } from "@/components/leader/LeaderPages";

export const metadata: Metadata = { title: "Download reports · Leader · Election Insight Portal" };

export default function Page() {
  return <Suspense fallback={null}><LeaderDownloads /></Suspense>;
}
