import type { Metadata } from "next";
import { AboutPage } from "@/components/public/PublicPages";

export const metadata: Metadata = { title: "About the model · Election Insight" };

export default function About() {
  return <AboutPage />;
}
