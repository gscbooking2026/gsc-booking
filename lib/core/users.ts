import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { createAdminClient } from "@/lib/supabase/admin";
import { withActorNames } from "@/lib/core/actors";

export const createUserInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  email: z.email("Enter a valid email"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  roleId: z.string().min(1, "Role is required"),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
});

export const updateUserInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  email: z.email("Enter a valid email"),
  password: z.string().min(8, "Password must be at least 8 characters").optional().or(z.literal("")),
  roleId: z.string().min(1, "Role is required"),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
});

export async function listUsers() {
  const users = await prisma.user.findMany({
    where: { deletedAt: null },
    orderBy: { email: "asc" },
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      roleId: true,
      role: { select: { id: true, name: true } },
      internalNote: true,
      lastUsedAt: true,
      createdBy: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  return withActorNames(users);
}

export function countUsers() {
  return prisma.user.count({ where: { deletedAt: null } });
}

export function listDeletedUsers() {
  return prisma.user.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      roleId: true,
      role: { select: { id: true, name: true } },
      lastUsedAt: true,
      createdAt: true,
    },
  });
}

export async function createUser(input: z.infer<typeof createUserInputSchema>, createdBy: bigint) {
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email: input.email,
    password: input.password,
    email_confirm: true,
  });
  if (error || !data.user) {
    throw new Error(error?.message ?? "Failed to create the staff auth account.");
  }

  try {
    return await prisma.user.create({
      data: {
        supabaseUid: data.user.id,
        name: input.name,
        email: input.email,
        roleId: BigInt(input.roleId),
        internalNote: input.internalNote || null,
        isActive: input.isActive ?? true,
        createdBy,
      },
      select: { id: true, name: true, email: true, isActive: true, roleId: true },
    });
  } catch (e) {
    // Roll back the auth account if the profile row failed (e.g. duplicate email race).
    await admin.auth.admin.deleteUser(data.user.id);
    throw e;
  }
}

export async function updateUser(id: bigint, input: z.infer<typeof updateUserInputSchema>, updatedBy: bigint) {
  const existing = await prisma.user.findUniqueOrThrow({ where: { id } });
  const admin = createAdminClient();

  const authUpdates: { email?: string; password?: string } = {};
  if (input.email !== existing.email) authUpdates.email = input.email;
  if (input.password) authUpdates.password = input.password;
  if (Object.keys(authUpdates).length > 0) {
    const { error } = await admin.auth.admin.updateUserById(existing.supabaseUid, authUpdates);
    if (error) throw new Error(error.message);
  }

  return prisma.user.update({
    where: { id },
    data: {
      name: input.name,
      email: input.email,
      roleId: BigInt(input.roleId),
      internalNote: input.internalNote || null,
      isActive: input.isActive,
      updatedBy,
    },
    select: { id: true, name: true, email: true, isActive: true, roleId: true },
  });
}

// The Supabase auth account is left alone on delete (not removed) so a restore
// can bring the same account back — session validity is already gated on
// `isActive` (see lib/auth/admin-auth.ts), which delete also flips off.
export function deleteUser(id: bigint) {
  return prisma.user.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
}

export function restoreUser(id: bigint) {
  return prisma.user.update({ where: { id }, data: { deletedAt: null, isActive: true } });
}
