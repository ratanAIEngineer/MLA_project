import type { Metadata } from "next";
import { Suspense } from "react";
import MlaView from "@/components/admin/MlaView";

export const metadata: Metadata = { title: "MLA dashboard · Super admin · Election Insight Portal" };

export default function AdminMlaPage({ params }: { params: Promise<{ personId: string; tab?: string[] }> }) {
  return (
    <Suspense fallback={<main className="adm grid min-h-screen place-items-center"><p className="adm-muted">Loading the dashboard…</p></main>}>
      <MlaView params={params} />
    </Suspense>
  );
}
