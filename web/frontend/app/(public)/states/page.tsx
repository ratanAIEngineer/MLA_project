import type { Metadata } from "next";
import { StatesPage } from "@/components/public/PublicPages";

export const metadata: Metadata = { title: "States · Election Insight" };

export default function States() {
  return <StatesPage />;
}
