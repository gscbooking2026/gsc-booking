import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { listPageQueryFields } from "@/lib/core/list-page";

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

/** Every package, unpaged — the Mini App's top-up sheet. */
export async function listCreditPackages() {
  const creditPackages = await prisma.creditPackage.findMany({ where: { deletedAt: null }, orderBy: { credits: "asc" } });
  return withActorNames(creditPackages);
}

/*
 * Settings › Credit Packages, paged by the database (2026-11-02) — see
 * list-page.ts. The list has no status chips and no search box, so only the
 * sort and the page are sent.
 */

export const CREDIT_PACKAGE_LIST_SORT_KEYS = [
  "id",
  "name",
  "credits",
  "price",
  "badge",
  "createdAt",
  "updatedAt",
] as const;

export const creditPackageListQuerySchema = z
  .object({
    ...listPageQueryFields,
    sort: z.enum(CREDIT_PACKAGE_LIST_SORT_KEYS).default("id"),
  })
  .omit({ q: true });

export type CreditPackageListQuery = z.infer<typeof creditPackageListQuerySchema>;

/** Every key is a column. Ties fall back to newest id so a page boundary never
 *  splits them unpredictably; an empty badge or date sinks last both ways, as
 *  the browser sort had it. */
export function creditPackageListOrderBy(
  sort: CreditPackageListQuery["sort"],
  dir: CreditPackageListQuery["dir"],
): Prisma.CreditPackageOrderByWithRelationInput[] {
  const tieBreak: Prisma.CreditPackageOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "name":
      return [{ name: dir }, tieBreak];
    case "credits":
      return [{ credits: dir }, tieBreak];
    case "price":
      return [{ price: dir }, tieBreak];
    case "badge":
      return [{ badge: { sort: dir, nulls: "last" } }, tieBreak];
    case "createdAt":
      return [{ createdAt: { sort: dir, nulls: "last" } }, tieBreak];
    case "updatedAt":
      return [{ updatedAt: { sort: dir, nulls: "last" } }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

/** One page of packages and how many there are in all. */
export async function listCreditPackagesPage(query: CreditPackageListQuery) {
  const where: Prisma.CreditPackageWhereInput = { deletedAt: null };
  const [total, creditPackages] = await Promise.all([
    prisma.creditPackage.count({ where }),
    prisma.creditPackage.findMany({
      where,
      orderBy: creditPackageListOrderBy(query.sort, query.dir),
      skip: query.offset,
      take: query.limit,
    }),
  ]);
  return { creditPackages: await withActorNames(creditPackages), total };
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
