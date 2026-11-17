import { SportsClient } from "./sports-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function SportsPage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <SettingsPageHeader title="Sports" />
      {allowed ? <SportsClient /> : <AccessDenied />}
    </div>
  );
}
