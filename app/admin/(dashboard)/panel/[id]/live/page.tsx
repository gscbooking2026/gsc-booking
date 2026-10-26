import { PanelLive } from "./live-client";
import { getAdminSession, hasPermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../../_components/access-denied";

/** Same permission as Live Courts — slots open the walk-in drawer here too. Editing
 *  the panel is a separate permission, so the empty board's "Add courts" link only
 *  shows for staff who can use it. */
export default async function PanelLivePage({ params }: PageProps<"/admin/panel/[id]/live">) {
  const { id } = await params;
  const session = await getAdminSession();
  if (!session || !hasPermission(session, "bookings.manage")) return <AccessDenied />;
  return <PanelLive id={id} canEdit={hasPermission(session, "settings.manage")} />;
}
