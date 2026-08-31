import "server-only";
import { cache } from "react";
import { NextResponse } from "next/server";
import { map, includes } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";

export type AdminSession = {
  userId: string; // bigint id, stringified
  supabaseUid: string;
  email: string;
  displayName: string;
  roleId: string;
  roleName: string;
  permissions: string[];
};

/**
 * Reads the Supabase Auth session and resolves it to our users/roles/permissions
 * rows. Wrapped in React's `cache()` so the layout and every page under it can
 * each call this per request without re-querying the database — Next.js request
 * memoization dedupes it to a single call.
 */
export const getAdminSession = cache(async (): Promise<AdminSession | null> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;

  const user = await prisma.user.findUnique({
    where: { supabaseUid: data.claims.sub },
    include: { role: { include: { permissions: { include: { permission: true } } } } },
  });
  if (!user || !user.isActive) return null;

  await prisma.user.update({ where: { id: user.id }, data: { lastUsedAt: new Date() } });

  return {
    userId: user.id.toString(),
    supabaseUid: user.supabaseUid,
    email: user.email,
    displayName: user.name,
    roleId: user.roleId.toString(),
    roleName: user.role.name,
    permissions: map(user.role.permissions, (rp) => rp.permission.code),
  };
});

export function hasPermission(session: AdminSession, key: string) {
  return includes(session.permissions, key);
}

/** Page-level guard: does the current session hold `permissionKey`? False if unauthenticated. */
export async function hasPagePermission(permissionKey: string) {
  const session = await getAdminSession();
  return session ? hasPermission(session, permissionKey) : false;
}

/**
 * Route Handler guard: returns the session if the caller is authenticated and
 * holds `permissionKey`, otherwise returns a ready-to-return NextResponse.
 * proxy.ts already blocks unauthenticated requests, so a missing session here
 * only happens for permission gaps, not missing auth.
 */
export async function requireApiPermission(
  permissionKey: string,
): Promise<{ session: AdminSession; error?: undefined } | { session?: undefined; error: NextResponse }> {
  const session = await getAdminSession();
  if (!session) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!hasPermission(session, permissionKey)) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { session };
}
