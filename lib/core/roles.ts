import { z } from "zod";
import { map } from "lodash-es";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { listPageQueryFields } from "@/lib/core/list-page";

export const updateRolePermissionsInputSchema = z.object({
  permissionIds: z.array(z.string().min(1)),
});

const roleRowSelect = {
  id: true,
  name: true,
  description: true,
  isSystem: true,
  permissions: { select: { permissionId: true } },
} satisfies Prisma.RoleSelect;

/** Every role, unpaged — the Users drawer's role picker. */
export function listRoles() {
  return prisma.role.findMany({
    orderBy: { name: "asc" },
    select: roleRowSelect,
  });
}

/*
 * Settings › Roles, paged by the database (2026-11-02) — see list-page.ts.
 * The list has no search or chips, so the query is the page and the sort.
 */

export const ROLE_LIST_SORT_KEYS = ["id", "name", "description", "permissions"] as const;

export const roleListQuerySchema = z.object({
  limit: listPageQueryFields.limit,
  offset: listPageQueryFields.offset,
  dir: listPageQueryFields.dir,
  sort: z.enum(ROLE_LIST_SORT_KEYS).default("id"),
});

export type RoleListQuery = z.infer<typeof roleListQuerySchema>;

/** Ties fall back to newest id so a page boundary never splits them
 *  unpredictably. */
export function roleListOrderBy(
  sort: RoleListQuery["sort"],
  dir: RoleListQuery["dir"],
): Prisma.RoleOrderByWithRelationInput[] {
  const tieBreak: Prisma.RoleOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "name":
      return [{ name: dir }, tieBreak];
    case "description":
      return [{ description: { sort: dir, nulls: "last" } }, tieBreak];
    // How many permissions the role grants — a count of `role_permissions` rows.
    case "permissions":
      return [{ permissions: { _count: dir } }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

/** One page of roles and how many there are in all. */
export async function listRolesPage(query: RoleListQuery) {
  const [total, roles] = await Promise.all([
    prisma.role.count(),
    prisma.role.findMany({
      orderBy: roleListOrderBy(query.sort, query.dir),
      skip: query.offset,
      take: query.limit,
      select: roleRowSelect,
    }),
  ]);
  return { roles, total };
}

export function listPermissions() {
  return prisma.permission.findMany({
    orderBy: [{ groupName: "asc" }, { name: "asc" }],
    select: { id: true, code: true, name: true, groupName: true },
  });
}

export async function updateRolePermissions(roleId: bigint, permissionIds: string[]) {
  const ids = map(permissionIds, (id) => BigInt(id));
  await prisma.$transaction([
    prisma.rolePermission.deleteMany({ where: { roleId, permissionId: { notIn: ids } } }),
    ...map(ids, (permissionId) =>
      prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId } },
        update: {},
        create: { roleId, permissionId },
      }),
    ),
  ]);

  return prisma.role.findUniqueOrThrow({
    where: { id: roleId },
    select: roleRowSelect,
  });
}
