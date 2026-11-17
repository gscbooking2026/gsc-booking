import { z } from "zod";
import { map } from "lodash-es";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { containsInsensitive, listPageQueryFields, loadInOrder, sortByValue } from "@/lib/core/list-page";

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

const TRAINER_INCLUDE = { branch: true, sports: { include: { sport: true } } } satisfies Prisma.TrainerInclude;

export async function listTrainers() {
  const trainers = await prisma.trainer.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    include: TRAINER_INCLUDE,
  });
  return withActorNames(trainers);
}

/*
 * Settings › Trainers, paged by the database (2026-11-02) — see list-page.ts.
 * Search, the status chip, the sort and the chip counts all run here, since a
 * client can only filter or sort the one page it holds.
 */

export const TRAINER_LIST_SORT_KEYS = [
  "id",
  "name",
  "branch",
  "contact",
  "sports",
  "status",
  "createdAt",
  "updatedAt",
] as const;

export const trainerListQuerySchema = z.object({
  ...listPageQueryFields,
  status: z.enum(["all", ...TRAINER_STATUSES]).default("all"),
  sort: z.enum(TRAINER_LIST_SORT_KEYS).default("id"),
});

export type TrainerListQuery = z.infer<typeof trainerListQuerySchema>;

/** Search over name, contact and branch name — a trainer with no branch
 *  ("Any branch") only matches on the other two. Every chip count is taken
 *  over this. */
export function trainerListBaseWhere(q: string): Prisma.TrainerWhereInput {
  const where: Prisma.TrainerWhereInput = { deletedAt: null };
  if (q) {
    const contains = containsInsensitive(q);
    where.OR = [{ name: contains }, { contact: contains }, { branch: { name: contains } }];
  }
  return where;
}

/** One chip's condition: the trainer's status, Available or On Leave. */
export function trainerChipWhere(status: TrainerListQuery["status"]): Prisma.TrainerWhereInput {
  return status === "all" ? {} : { status };
}

/** Every key but Branch, which `pageByBranch` sorts. Ties fall back to newest
 *  id so a page boundary never splits them unpredictably. */
export function trainerListOrderBy(
  sort: Exclude<TrainerListQuery["sort"], "branch">,
  dir: TrainerListQuery["dir"],
): Prisma.TrainerOrderByWithRelationInput[] {
  const tieBreak: Prisma.TrainerOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "name":
      return [{ name: dir }, tieBreak];
    case "contact":
      return [{ contact: { sort: dir, nulls: "last" } }, tieBreak];
    // How many sports the trainer coaches — a count of `trainer_sports` rows.
    case "sports":
      return [{ sports: { _count: dir } }, tieBreak];
    case "status":
      return [{ status: dir }, tieBreak];
    case "createdAt":
      return [{ createdAt: { sort: dir, nulls: "last" } }, tieBreak];
    case "updatedAt":
      return [{ updatedAt: { sort: dir, nulls: "last" } }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

/**
 * One page of trainers, how many match in all, and the chip counts.
 *
 * Counts are taken over search only, never the picked chip, so every chip's
 * badge says what clicking it would show.
 */
export async function listTrainersPage(query: TrainerListQuery) {
  const base = trainerListBaseWhere(query.q);
  const where: Prisma.TrainerWhereInput = { AND: [base, trainerChipWhere(query.status)] };

  const [total, all, available, onLeave, overall, trainers] = await Promise.all([
    prisma.trainer.count({ where }),
    prisma.trainer.count({ where: base }),
    prisma.trainer.count({ where: { AND: [base, trainerChipWhere("available")] } }),
    prisma.trainer.count({ where: { AND: [base, trainerChipWhere("on_leave")] } }),
    prisma.trainer.count({ where: { deletedAt: null } }),
    query.sort === "branch"
      ? pageByBranch(where, query)
      : prisma.trainer.findMany({
          where,
          orderBy: trainerListOrderBy(query.sort, query.dir),
          skip: query.offset,
          take: query.limit,
          include: TRAINER_INCLUDE,
        }),
  ]);

  return {
    trainers: await withActorNames(trainers),
    total,
    counts: { all, available, on_leave: onLeave } as Record<string, number>,
    /** Every trainer, unfiltered — the "2 of 17" line. */
    overall,
  };
}

/** Branch is optional, and a trainer without one ("Any branch") goes last in
 *  both directions. Prisma can't put a missing relation last when ordering by
 *  its name, so the matching ids are sorted here and only the page is loaded. */
async function pageByBranch(where: Prisma.TrainerWhereInput, query: TrainerListQuery) {
  const rows = await prisma.trainer.findMany({
    where,
    orderBy: { id: "desc" },
    select: { id: true, branch: { select: { name: true } } },
  });
  const ordered = sortByValue(rows, (r) => r.branch?.name, query.dir);
  const ids = map(ordered.slice(query.offset, query.offset + query.limit), (r) => r.id);
  return loadInOrder(ids, (page) =>
    prisma.trainer.findMany({ where: { id: { in: page } }, include: TRAINER_INCLUDE }),
  );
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
