import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth/admin-auth";

export default async function AdminIndexPage() {
  const session = await getAdminSession();
  redirect(session ? "/admin/live-courts" : "/admin/login");
}
