import { requireStaffPage } from "@/server/auth/page-guard";

export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireStaffPage("kitchen");
  return children;
}
