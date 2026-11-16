import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createAdminClient } from "@/lib/supabase/admin";
import { withActorNames } from "@/lib/core/actors";
import { listPageQueryFields } from "@/lib/core/list-page";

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

/** What a Settings › Users row carries — never the auth account's ids. */
const userRowSelect = {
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
} satisfies Prisma.UserSelect;

export async function listUsers() {
  const users = await prisma.user.findMany({
    where: { deletedAt: null },
    orderBy: { email: "asc" },
    select: userRowSelect,
  });
  return withActorNames(users);
}

/*
 * Settings › Users, paged by the database (2026-11-02) — see list-page.ts.
 * The list has no search or status chips (only All / Deleted, and Deleted is
 * its own panel), so the query is the page and the sort.
 */

export const USER_LIST_SORT_KEYS = ["id", "name", "email", "role", "status", "createdAt", "updatedAt"] as const;

export const userListQuerySchema = z.object({
  limit: listPageQueryFields.limit,
  offset: listPageQueryFields.offset,
  dir: listPageQueryFields.dir,
  sort: z.enum(USER_LIST_SORT_KEYS).default("id"),
});

export type UserListQuery = z.infer<typeof userListQuerySchema>;

/** Every key is a column or the role's name. Ties fall back to newest id so a
 *  page boundary never splits them unpredictably. */
export function userListOrderBy(
  sort: UserListQuery["sort"],
  dir: UserListQuery["dir"],
): Prisma.UserOrderByWithRelationInput[] {
  const tieBreak: Prisma.UserOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "name":
      return [{ name: dir }, tieBreak];
    case "email":
      return [{ email: dir }, tieBreak];
    case "role":
      return [{ role: { name: dir } }, tieBreak];
    // Suspended (is_active off) before Active, ascending.
    case "status":
      return [{ isActive: dir }, tieBreak];
    case "createdAt":
      return [{ createdAt: { sort: dir, nulls: "last" } }, tieBreak];
    case "updatedAt":
      return [{ updatedAt: { sort: dir, nulls: "last" } }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

/** One page of users and how many there are in all. */
export async function listUsersPage(query: UserListQuery) {
  const where: Prisma.UserWhereInput = { deletedAt: null };
  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: userListOrderBy(query.sort, query.dir),
      skip: query.offset,
      take: query.limit,
      select: userRowSelect,
    }),
  ]);
  return { users: await withActorNames(users), total };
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
