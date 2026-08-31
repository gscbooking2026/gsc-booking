import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";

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

export async function listCreditAdjustmentTypes() {
  const types = await prisma.taxonomy.findMany({
    where: { type: TAXONOMY_TYPE, deletedAt: null },
    orderBy: { name: "asc" },
  });
  return withActorNames(types);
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
