import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";
import { UsersClient } from "./users-client";
import { RolesClient } from "./roles-client";
import { SettingsPageHeader } from "../_components/settings-page-header";

export default async function UsersPage() {
  const allowed = await hasPagePermission("users.manage");

  return (
    <div>
      <SettingsPageHeader title="Users & Roles" />
      {!allowed ? (
        <AccessDenied />
      ) : (
        <Tabs defaultValue="users">
          <TabsList>
            <TabsTrigger value="users">Users</TabsTrigger>
            <TabsTrigger value="roles">Roles</TabsTrigger>
          </TabsList>
          <TabsContent value="users">
            <UsersClient />
          </TabsContent>
          <TabsContent value="roles">
            <RolesClient />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
