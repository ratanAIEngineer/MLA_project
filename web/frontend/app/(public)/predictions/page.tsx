import type { Metadata } from "next";
import { SeatPredictions } from "@/components/public/PublicPages";

export const metadata: Metadata = { title: "Seat predictions · Election Insight" };

export default function PredictionsPage() {
  return <SeatPredictions />;
}
