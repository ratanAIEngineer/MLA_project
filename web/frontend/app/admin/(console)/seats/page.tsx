import type { Metadata } from "next";
import SeatPredictions from "@/components/admin/SeatPredictions";

export const metadata: Metadata = { title: "Seat Predictions · Super admin · Election Insight Portal" };

export default function Page() {
  return <SeatPredictions />;
}
