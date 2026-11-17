import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth/admin-auth";
import { DashboardShell } from "./dashboard-shell";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getAdminSession();
  if (!session) {
    redirect("/admin/login");
  }

  return <DashboardShell session={session}>{children}</DashboardShell>;
}
