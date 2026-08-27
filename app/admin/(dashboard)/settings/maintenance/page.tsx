import { MaintenanceClient } from "./maintenance-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function MaintenancePage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <SettingsPageHeader title="Court Maintenance" />
      {allowed ? <MaintenanceClient /> : <AccessDenied />}
    </div>
  );
}
