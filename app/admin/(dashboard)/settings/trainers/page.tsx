import { TrainersClient } from "./trainers-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function TrainersPage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <SettingsPageHeader title="Trainers" />
      {allowed ? <TrainersClient /> : <AccessDenied />}
    </div>
  );
}
