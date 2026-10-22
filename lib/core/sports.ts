import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";

export const gameInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  code: z.string().trim().min(1, "Code is required").max(255),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
});

type GameInput = z.infer<typeof gameInputSchema>;

export async function listGames() {
  const games = await prisma.game.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    include: { _count: { select: { courts: true } } },
  });
  return withActorNames(games);
}

export function countGames() {
  return prisma.game.count({ where: { deletedAt: null } });
}

export function listDeletedGames() {
  return prisma.game.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    include: { _count: { select: { courts: true } } },
  });
}

export function createGame(input: GameInput, createdBy: bigint) {
  return prisma.game.create({
    data: { ...input, internalNote: input.internalNote || null, isActive: input.isActive ?? true, createdBy },
  });
}

export function updateGame(id: bigint, input: GameInput, updatedBy: bigint) {
  return prisma.game.update({
    where: { id },
    data: { ...input, internalNote: input.internalNote || null, isActive: input.isActive ?? true, updatedBy },
  });
}

export function deleteGame(id: bigint) {
  return prisma.game.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreGame(id: bigint) {
  return prisma.game.update({ where: { id }, data: { deletedAt: null } });
}
