import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth/admin-auth";
import { getProfile } from "@/lib/core/profile";
import { ProfileClient } from "./profile-client";

export default async function ProfilePage() {
  const session = await getAdminSession();
  // The layout already redirects, but this keeps `session` narrowed for TS.
  if (!session) redirect("/admin/login");

  const profile = await getProfile(BigInt(session.userId));

  return (
    <div>
      <h1 className="mb-6 text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
        My Profile
      </h1>
      <ProfileClient
        profile={{
          name: profile.name,
          email: profile.email,
          roleName: profile.role.name,
          lastUsedAt: profile.lastUsedAt?.toISOString() ?? null,
          createdAt: profile.createdAt?.toISOString() ?? null,
        }}
      />
    </div>
  );
}
