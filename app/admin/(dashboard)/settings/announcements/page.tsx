import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { AnnouncementsClient } from "./announcements-client";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function AnnouncementsPage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <SettingsPageHeader title="Announcements" />
      {allowed ? <AnnouncementsClient /> : <AccessDenied />}
    </div>
  );
}
