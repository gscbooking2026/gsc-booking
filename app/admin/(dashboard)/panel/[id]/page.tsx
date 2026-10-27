import { PanelEditor } from "./panel-editor";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";

export default async function PanelPage({ params }: PageProps<"/admin/panel/[id]">) {
  const { id } = await params;
  const allowed = await hasPagePermission("settings.manage");
  if (!allowed) return <AccessDenied />;
  return <PanelEditor id={id} />;
}
