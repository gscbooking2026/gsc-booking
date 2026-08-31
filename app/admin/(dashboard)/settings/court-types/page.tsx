import { CourtTypesClient } from "./court-types-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function CourtTypesPage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <SettingsPageHeader title="Court Types" />
      {allowed ? <CourtTypesClient /> : <AccessDenied />}
    </div>
  );
}
