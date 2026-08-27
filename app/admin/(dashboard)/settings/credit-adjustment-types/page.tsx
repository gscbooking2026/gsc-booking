import { CreditAdjustmentTypesClient } from "./credit-adjustment-types-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function CreditAdjustmentTypesPage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <SettingsPageHeader title="Credit Adjustment Types" />
      {allowed ? <CreditAdjustmentTypesClient /> : <AccessDenied />}
    </div>
  );
}
