import { redirect } from "next/navigation";
import { requireStaffPage } from "@/server/auth/page-guard";

/** Send each role to its main screen. */
export default async function Dashboard() {
  const staff = await requireStaffPage();
  if (staff.role === "kitchen") redirect("/kitchen");
  if (staff.role === "waiter") redirect("/floor");
  redirect("/admin/orders");
}
