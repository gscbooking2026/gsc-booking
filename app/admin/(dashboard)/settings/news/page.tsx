import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { NewsClient } from "./news-client";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function NewsPage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <SettingsPageHeader title="News & Updates" />
      {allowed ? <NewsClient /> : <AccessDenied />}
    </div>
  );
}
