import type { Metadata } from "next";
import AdminConsole from "@/components/AdminConsole";

export const metadata: Metadata = { title: "Activity log · Super admin · Election Insight Portal" };

export default function Page() {
  return <AdminConsole view="activity" />;
}
