import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth/admin-auth";
import { DashboardNav } from "./nav";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getAdminSession();
  if (!session) {
    redirect("/admin/login");
  }

  return (
    <div className="flex min-h-screen bg-[#F5F6F8] text-[#16151F]">
      <DashboardNav session={session} />
      <main className="flex-1 px-8 py-7">{children}</main>
    </div>
  );
}
