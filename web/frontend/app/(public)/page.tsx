import type { Metadata } from "next";
import PublicHome from "@/components/public/PublicHome";

export const metadata: Metadata = { title: "Election Insight · Assembly seat forecasts" };

export default function HomePage() {
  return <PublicHome />;
}
