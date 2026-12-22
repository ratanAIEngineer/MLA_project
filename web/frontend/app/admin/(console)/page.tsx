import { redirect } from "next/navigation";

/** /admin opens the overview at its own address. */
export default function AdminIndex() {
  redirect("/admin/overview");
}
