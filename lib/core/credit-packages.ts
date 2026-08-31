import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";

export const creditPackageInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  credits: z.coerce.number().positive("Credits must be greater than 0"),
  price: z.coerce.number().positive("Price must be greater than 0"),
  badge: z.string().trim().max(255).optional().nullable(),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
});

type CreditPackageInput = z.infer<typeof creditPackageInputSchema>;

function toData(input: CreditPackageInput) {
  return {
    name: input.name,
    credits: input.credits,
    price: input.price,
    badge: input.badge ?? null,
    internalNote: input.internalNote || null,
    isActive: input.isActive ?? true,
  };
}

export async function listCreditPackages() {
  const creditPackages = await prisma.creditPackage.findMany({ where: { deletedAt: null }, orderBy: { credits: "asc" } });
  return withActorNames(creditPackages);
}

export function countCreditPackages() {
  return prisma.creditPackage.count({ where: { deletedAt: null } });
}

export function listDeletedCreditPackages() {
  return prisma.creditPackage.findMany({ where: { deletedAt: { not: null } }, orderBy: { deletedAt: "desc" } });
}

export function createCreditPackage(input: CreditPackageInput, createdBy: bigint) {
  return prisma.creditPackage.create({ data: { ...toData(input), createdBy } });
}

export function updateCreditPackage(id: bigint, input: CreditPackageInput, updatedBy: bigint) {
  return prisma.creditPackage.update({ where: { id }, data: { ...toData(input), updatedBy } });
}

export function deleteCreditPackage(id: bigint) {
  return prisma.creditPackage.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreCreditPackage(id: bigint) {
  return prisma.creditPackage.update({ where: { id }, data: { deletedAt: null } });
}
