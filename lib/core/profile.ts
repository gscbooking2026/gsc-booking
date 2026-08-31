import { z } from "zod";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { prisma } from "@/lib/prisma";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Self-service profile editing — what a signed-in staff member may change about
 * their own account. Deliberately narrower than `updateUserInputSchema` in
 * lib/core/users.ts: role, active state and the internal note stay off-limits
 * here so nobody can promote themselves out of Users & Roles.
 */
export const updateProfileInputSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(255),
    email: z.email("Enter a valid email"),
    currentPassword: z.string().optional().or(z.literal("")),
    newPassword: z.string().min(8, "New password must be at least 8 characters").optional().or(z.literal("")),
  })
  .transform((v) => ({
    name: v.name,
    email: v.email,
    currentPassword: v.currentPassword || null,
    newPassword: v.newPassword || null,
  }));

export type UpdateProfileInput = z.output<typeof updateProfileInputSchema>;

export async function getProfile(id: bigint) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      lastUsedAt: true,
      createdAt: true,
      role: { select: { id: true, name: true } },
    },
  });
  return { ...user, id: user.id.toString(), role: { ...user.role, id: user.role.id.toString() } };
}

/**
 * Re-checks the caller's password without touching the request's session
 * cookies — a throwaway client with `persistSession: false` signs in purely to
 * confirm the credential, then the resulting tokens are dropped on the floor.
 */
async function verifyPassword(email: string, password: string) {
  const supabase = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  return !error;
}

export async function updateOwnProfile(id: bigint, input: UpdateProfileInput) {
  const existing = await prisma.user.findUniqueOrThrow({ where: { id } });

  const emailChanged = input.email !== existing.email;
  const changingPassword = Boolean(input.newPassword);

  // Name-only edits go through unchallenged; anything that changes how the
  // account is signed into has to be confirmed with the current password.
  if (emailChanged || changingPassword) {
    if (!input.currentPassword) {
      throw new Error("Enter your current password to change your email or password.");
    }
    // Verify against the email on file — the new one isn't live yet.
    if (!(await verifyPassword(existing.email, input.currentPassword))) {
      throw new Error("That current password is incorrect.");
    }
  }

  if (emailChanged || changingPassword) {
    const admin = createAdminClient();
    const authUpdates: { email?: string; password?: string } = {};
    if (emailChanged) authUpdates.email = input.email;
    if (input.newPassword) authUpdates.password = input.newPassword;

    const { error } = await admin.auth.admin.updateUserById(existing.supabaseUid, authUpdates);
    if (error) throw new Error(error.message);
  }

  const user = await prisma.user.update({
    where: { id },
    data: { name: input.name, email: input.email, updatedBy: id },
    select: { id: true, name: true, email: true },
  });
  return { ...user, id: user.id.toString() };
}
