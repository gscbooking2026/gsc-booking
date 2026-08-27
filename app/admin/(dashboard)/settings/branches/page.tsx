import { BranchesClient } from "./branches-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function BranchesPage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <SettingsPageHeader title="Branches" />
      {allowed ? <BranchesClient /> : <AccessDenied />}
    </div>
  );
}
