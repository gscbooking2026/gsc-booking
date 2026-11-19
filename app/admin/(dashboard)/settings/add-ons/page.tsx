import { AddOnsClient } from "./add-ons-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function AddOnsPage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <SettingsPageHeader title="Add-ons" />
      {allowed ? <AddOnsClient /> : <AccessDenied />}
    </div>
  );
}
