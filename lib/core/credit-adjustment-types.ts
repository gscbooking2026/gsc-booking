import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { listPageQueryFields } from "@/lib/core/list-page";

// Credit Adjustment Types are modeled as taxonomies rows scoped to this type —
// the generic lookup table's intended use ("adding new categories without a
// new table"), matching credit_history_logs.action being a free-text field.
const TAXONOMY_TYPE = "credit_adjustment";

export const creditAdjustmentTypeInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
});

type CreditAdjustmentTypeInput = z.infer<typeof creditAdjustmentTypeInputSchema>;

/** Every type, unpaged — the customer ledger's adjustment picker. */
export async function listCreditAdjustmentTypes() {
  const types = await prisma.taxonomy.findMany({
    where: { type: TAXONOMY_TYPE, deletedAt: null },
    orderBy: { name: "asc" },
  });
  return withActorNames(types);
}

/*
 * Settings › Credit Adjustment Types, paged by the database (2026-11-02) — see
 * list-page.ts. The list has no status chips and no search box, so only the
 * sort and the page are sent.
 */

export const CREDIT_ADJUSTMENT_TYPE_LIST_SORT_KEYS = ["id", "name", "createdAt", "updatedAt"] as const;

export const creditAdjustmentTypeListQuerySchema = z
  .object({
    ...listPageQueryFields,
    sort: z.enum(CREDIT_ADJUSTMENT_TYPE_LIST_SORT_KEYS).default("id"),
  })
  .omit({ q: true });

export type CreditAdjustmentTypeListQuery = z.infer<typeof creditAdjustmentTypeListQuerySchema>;

/** Every key is a column. Ties fall back to newest id so a page boundary never
 *  splits them unpredictably. */
export function creditAdjustmentTypeListOrderBy(
  sort: CreditAdjustmentTypeListQuery["sort"],
  dir: CreditAdjustmentTypeListQuery["dir"],
): Prisma.TaxonomyOrderByWithRelationInput[] {
  const tieBreak: Prisma.TaxonomyOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "name":
      return [{ name: dir }, tieBreak];
    case "createdAt":
      return [{ createdAt: { sort: dir, nulls: "last" } }, tieBreak];
    case "updatedAt":
      return [{ updatedAt: { sort: dir, nulls: "last" } }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

/** One page of types and how many there are in all. */
export async function listCreditAdjustmentTypesPage(query: CreditAdjustmentTypeListQuery) {
  const where: Prisma.TaxonomyWhereInput = { type: TAXONOMY_TYPE, deletedAt: null };
  const [total, types] = await Promise.all([
    prisma.taxonomy.count({ where }),
    prisma.taxonomy.findMany({
      where,
      orderBy: creditAdjustmentTypeListOrderBy(query.sort, query.dir),
      skip: query.offset,
      take: query.limit,
    }),
  ]);
  return { creditAdjustmentTypes: await withActorNames(types), total };
}

export function countCreditAdjustmentTypes() {
  return prisma.taxonomy.count({ where: { type: TAXONOMY_TYPE, deletedAt: null } });
}

export function listDeletedCreditAdjustmentTypes() {
  return prisma.taxonomy.findMany({
    where: { type: TAXONOMY_TYPE, deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
  });
}

export function createCreditAdjustmentType(input: CreditAdjustmentTypeInput, createdBy: bigint) {
  return prisma.taxonomy.create({
    data: {
      name: input.name,
      type: TAXONOMY_TYPE,
      internalNote: input.internalNote || null,
      isActive: input.isActive ?? true,
      createdBy,
    },
  });
}

export function updateCreditAdjustmentType(id: bigint, input: CreditAdjustmentTypeInput, updatedBy: bigint) {
  return prisma.taxonomy.update({
    where: { id },
    data: {
      name: input.name,
      internalNote: input.internalNote || null,
      isActive: input.isActive ?? true,
      updatedBy,
    },
  });
}

export function deleteCreditAdjustmentType(id: bigint) {
  return prisma.taxonomy.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreCreditAdjustmentType(id: bigint) {
  return prisma.taxonomy.update({ where: { id }, data: { deletedAt: null } });
}
