import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { BannersClient } from "./banners-client";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function BannersPage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <SettingsPageHeader title="Banners" />
      {allowed ? <BannersClient /> : <AccessDenied />}
    </div>
  );
}
