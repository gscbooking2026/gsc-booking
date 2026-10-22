import { z } from "zod";
import { map } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";

export const TRAINER_STATUSES = ["available", "on_leave"] as const;

export const trainerInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  contact: z.string().trim().max(255).optional().nullable(),
  branchId: z.string().optional().nullable(),
  sportIds: z.array(z.string()).default([]),
  hourlyRate: z.coerce.number().positive().optional().nullable(),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(TRAINER_STATUSES),
  isActive: z.boolean().optional(),
});

type TrainerInput = z.infer<typeof trainerInputSchema>;

const TRAINER_INCLUDE = { branch: true, sports: { include: { sport: true } } };

export async function listTrainers() {
  const trainers = await prisma.trainer.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    include: TRAINER_INCLUDE,
  });
  return withActorNames(trainers);
}

export function countTrainers() {
  return prisma.trainer.count({ where: { deletedAt: null } });
}

export function listDeletedTrainers() {
  return prisma.trainer.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    include: TRAINER_INCLUDE,
  });
}

export function createTrainer(input: TrainerInput, createdBy: bigint) {
  const { sportIds, ...rest } = input;
  return prisma.trainer.create({
    data: {
      name: rest.name,
      contact: rest.contact ?? null,
      branchId: rest.branchId ? BigInt(rest.branchId) : null,
      hourlyRate: rest.hourlyRate ?? null,
      internalNote: rest.internalNote || null,
      status: rest.status,
      isActive: rest.isActive ?? true,
      createdBy,
      sports: { create: map(sportIds, (sportId) => ({ sportId: BigInt(sportId), isActive: true })) },
    },
    include: TRAINER_INCLUDE,
  });
}

export async function updateTrainer(id: bigint, input: TrainerInput, updatedBy: bigint) {
  const { sportIds, ...rest } = input;
  return prisma.$transaction(async (tx) => {
    await tx.trainerSport.deleteMany({ where: { trainerId: id } });
    return tx.trainer.update({
      where: { id },
      data: {
        name: rest.name,
        contact: rest.contact ?? null,
        branchId: rest.branchId ? BigInt(rest.branchId) : null,
        hourlyRate: rest.hourlyRate ?? null,
        internalNote: rest.internalNote || null,
        status: rest.status,
        isActive: rest.isActive ?? true,
        updatedBy,
        sports: { create: map(sportIds, (sportId) => ({ sportId: BigInt(sportId), isActive: true })) },
      },
      include: TRAINER_INCLUDE,
    });
  });
}

export function deleteTrainer(id: bigint) {
  return prisma.trainer.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreTrainer(id: bigint) {
  return prisma.trainer.update({ where: { id }, data: { deletedAt: null } });
}
