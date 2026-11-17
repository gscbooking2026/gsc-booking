import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { containsInsensitive, listPageQueryFields } from "@/lib/core/list-page";

export const sportInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  code: z.string().trim().min(1, "Code is required").max(255),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
});

type SportInput = z.infer<typeof sportInputSchema>;

/** The Courts column counts every `court_sports` row on the sport, deleted
 *  courts' too — the same count the delete dialog checks. */
const sportRowInclude = { _count: { select: { courts: true } } } satisfies Prisma.SportInclude;

/** Every sport, unpaged — the sport pickers on Courts and Trainers. */
export async function listSports() {
  const sports = await prisma.sport.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    include: sportRowInclude,
  });
  return withActorNames(sports);
}

/*
 * Settings › Sports, paged by the database (2026-11-02) — see list-page.ts.
 * The list has no status chips (the bar only carries All/Deleted) and no search
 * box; `q` still searches name and code so the query reads like the others.
 */

export const SPORT_LIST_SORT_KEYS = ["id", "name", "code", "courts", "createdAt", "updatedAt"] as const;

export const sportListQuerySchema = z.object({
  ...listPageQueryFields,
  sort: z.enum(SPORT_LIST_SORT_KEYS).default("id"),
});

export type SportListQuery = z.infer<typeof sportListQuerySchema>;

export function sportListBaseWhere(q: string): Prisma.SportWhereInput {
  const where: Prisma.SportWhereInput = { deletedAt: null };
  if (q) {
    const contains = containsInsensitive(q);
    where.OR = [{ name: contains }, { code: contains }];
  }
  return where;
}

/** Every key is a column or the courts count, so the database sorts them all.
 *  Ties fall back to newest id so a page boundary never splits them
 *  unpredictably. */
export function sportListOrderBy(
  sort: SportListQuery["sort"],
  dir: SportListQuery["dir"],
): Prisma.SportOrderByWithRelationInput[] {
  const tieBreak: Prisma.SportOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "name":
      return [{ name: dir }, tieBreak];
    case "code":
      return [{ code: dir }, tieBreak];
    case "courts":
      return [{ courts: { _count: dir } }, tieBreak];
    case "createdAt":
      return [{ createdAt: { sort: dir, nulls: "last" } }, tieBreak];
    case "updatedAt":
      return [{ updatedAt: { sort: dir, nulls: "last" } }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

/** One page of sports and how many match in all. */
export async function listSportsPage(query: SportListQuery) {
  const where = sportListBaseWhere(query.q);

  const [total, overall, sports] = await Promise.all([
    prisma.sport.count({ where }),
    prisma.sport.count({ where: { deletedAt: null } }),
    prisma.sport.findMany({
      where,
      orderBy: sportListOrderBy(query.sort, query.dir),
      skip: query.offset,
      take: query.limit,
      include: sportRowInclude,
    }),
  ]);

  return {
    sports: await withActorNames(sports),
    total,
    /** Every sport, unfiltered — the "2 of 5" line. */
    overall,
  };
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
