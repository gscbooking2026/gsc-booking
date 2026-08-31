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
      {/* min-w-0 so wide children (tables, the availability grid) scroll inside their
          own container instead of stretching this flex item past the viewport — on an
          iPad that difference is the whole page sliding sideways. */}
      <main className="min-w-0 flex-1 px-4 py-5 lg:px-8 lg:py-7">{children}</main>
    </div>
  );
}
