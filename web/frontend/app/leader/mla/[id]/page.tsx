import type { Metadata } from "next";
import { Suspense } from "react";
import LeaderReport from "@/components/leader/LeaderReport";

export const metadata: Metadata = { title: "MLA report · Leader · Election Insight Portal" };

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<main className="grid min-h-screen place-items-center"><p>Loading the report…</p></main>}>
      <LeaderReport params={params} />
    </Suspense>
  );
}
