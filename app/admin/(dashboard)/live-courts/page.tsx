import { LiveCourtsClient } from "./live-courts-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../_components/access-denied";

export default async function LiveCourtsPage() {
  const allowed = await hasPagePermission("bookings.manage");
  if (!allowed) return <AccessDenied />;
  return <LiveCourtsClient />;
}
