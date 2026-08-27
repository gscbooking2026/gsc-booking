import { CreditPackagesClient } from "./credit-packages-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function CreditPackagesPage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <SettingsPageHeader title="Credit Packages" />
      {allowed ? <CreditPackagesClient /> : <AccessDenied />}
    </div>
  );
}
