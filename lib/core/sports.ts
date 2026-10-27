import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";

export const sportInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  code: z.string().trim().min(1, "Code is required").max(255),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
});

type SportInput = z.infer<typeof sportInputSchema>;

export async function listSports() {
  const sports = await prisma.sport.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    include: { _count: { select: { courts: true } } },
  });
  return withActorNames(sports);
}

export function countSports() {
  return prisma.sport.count({ where: { deletedAt: null } });
}

export function listDeletedSports() {
  return prisma.sport.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    include: { _count: { select: { courts: true } } },
  });
}

export function createSport(input: SportInput, createdBy: bigint) {
  return prisma.sport.create({
    data: { ...input, internalNote: input.internalNote || null, isActive: input.isActive ?? true, createdBy },
  });
}

export function updateSport(id: bigint, input: SportInput, updatedBy: bigint) {
  return prisma.sport.update({
    where: { id },
    data: { ...input, internalNote: input.internalNote || null, isActive: input.isActive ?? true, updatedBy },
  });
}

export function deleteSport(id: bigint) {
  return prisma.sport.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreSport(id: bigint) {
  return prisma.sport.update({ where: { id }, data: { deletedAt: null } });
}
