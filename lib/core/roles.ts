import { z } from "zod";
import { map } from "lodash-es";
import { prisma } from "@/lib/prisma";

export const updateRolePermissionsInputSchema = z.object({
  permissionIds: z.array(z.string().min(1)),
});

export function listRoles() {
  return prisma.role.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      description: true,
      isSystem: true,
      permissions: { select: { permissionId: true } },
    },
  });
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
    select: {
      id: true,
      name: true,
      description: true,
      isSystem: true,
      permissions: { select: { permissionId: true } },
    },
  });
}
