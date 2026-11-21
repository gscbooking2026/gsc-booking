import { z } from "zod";
import { map } from "lodash-es";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { listPageQueryFields } from "@/lib/core/list-page";
import { imageSchema, readStoredImage, staleImagePath } from "@/lib/storage-images";
import {
  ADD_ON_IMAGE_TARGET,
  ADD_ON_PRICE_UNITS,
  type AddOnPriceUnit,
  type AvailableAddOn,
} from "@/lib/core/add-on-rules";

/*
 * Add-on services (2026-11-18): Settings › Add-Ons. Branch-scoped the same way
 * coupons are (add_on_branches), soft-deleted like credit packages.
 */

export const addOnInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  price: z.coerce.number().positive("Price must be greater than 0").max(999999.99),
  couponApplicable: z.boolean().optional(),
  priceUnit: z.enum(ADD_ON_PRICE_UNITS).optional(),
  isActive: z.boolean().optional(),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  branchIds: z.array(z.string()).min(1, "Select at least one branch"),
  // Optional: a request that leaves it out keeps the image; null removes it.
  image: imageSchema(ADD_ON_IMAGE_TARGET.bucket).nullable().optional(),
});

type AddOnInput = z.infer<typeof addOnInputSchema>;

function toData(input: AddOnInput) {
  return {
    name: input.name,
    price: input.price,
    couponApplicable: input.couponApplicable ?? true,
    priceUnit: input.priceUnit ?? "booking",
    isActive: input.isActive ?? true,
    internalNote: input.internalNote || null,
    // Prisma writes JSON null for a plain `null`; DbNull is SQL NULL.
    ...(input.image !== undefined ? { image: input.image ?? Prisma.DbNull } : {}),
  };
}

const BRANCHES_INCLUDE = { branches: { include: { branch: true } } } as const;

function branchRows(branchIds: string[]) {
  return { create: map(branchIds, (branchId) => ({ branchId: BigInt(branchId), isActive: true })) };
}

export const ADD_ON_LIST_SORT_KEYS = [
  "id",
  "name",
  "price",
  "status",
  "createdAt",
  "updatedAt",
] as const;

export const addOnListQuerySchema = z
  .object({
    ...listPageQueryFields,
    sort: z.enum(ADD_ON_LIST_SORT_KEYS).default("id"),
  })
  .omit({ q: true });

export type AddOnListQuery = z.infer<typeof addOnListQuerySchema>;

function addOnListOrderBy(
  sort: AddOnListQuery["sort"],
  dir: AddOnListQuery["dir"],
): Prisma.AddOnOrderByWithRelationInput[] {
  const tieBreak: Prisma.AddOnOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "name":
      return [{ name: dir }, tieBreak];
    case "price":
      return [{ price: dir }, tieBreak];
    case "status":
      return [{ isActive: dir }, tieBreak];
    case "createdAt":
      return [{ createdAt: { sort: dir, nulls: "last" } }, tieBreak];
    case "updatedAt":
      return [{ updatedAt: { sort: dir, nulls: "last" } }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

/** One page of add-ons and how many there are in all. */
export async function listAddOnsPage(query: AddOnListQuery) {
  const where: Prisma.AddOnWhereInput = { deletedAt: null };
  const [total, addOns] = await Promise.all([
    prisma.addOn.count({ where }),
    prisma.addOn.findMany({
      where,
      orderBy: addOnListOrderBy(query.sort, query.dir),
      skip: query.offset,
      take: query.limit,
      include: BRANCHES_INCLUDE,
    }),
  ]);
  return { addOns: await withActorNames(addOns), total };
}

export function countAddOns() {
  return prisma.addOn.count({ where: { deletedAt: null } });
}

export function listDeletedAddOns() {
  return prisma.addOn.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    include: BRANCHES_INCLUDE,
  });
}

export function createAddOn(input: AddOnInput, createdBy: bigint) {
  return prisma.addOn.create({
    data: { ...toData(input), createdBy, branches: branchRows(input.branchIds) },
    include: BRANCHES_INCLUDE,
  });
}

/** Saves, and returns the bucket path of the image file the add-on stopped
 *  using (if any) for the route to delete — not deleted here, because client
 *  components import this module (via bookings.ts) and image-storage is
 *  server-only. */
export async function updateAddOn(id: bigint, input: AddOnInput, updatedBy: bigint) {
  const before = await prisma.addOn.findUnique({ where: { id }, select: { image: true } });
  const addOn = await prisma.$transaction(async (tx) => {
    await tx.addOnBranch.deleteMany({ where: { addOnId: id } });
    return tx.addOn.update({
      where: { id },
      data: { ...toData(input), updatedBy, branches: branchRows(input.branchIds) },
      include: BRANCHES_INCLUDE,
    });
  });
  const { bucket } = ADD_ON_IMAGE_TARGET;
  const stale = before ? staleImagePath(bucket, readStoredImage(before.image), input.image) : null;
  return { addOn, stale };
}

export function deleteAddOn(id: bigint) {
  return prisma.addOn.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreAddOn(id: bigint) {
  return prisma.addOn.update({ where: { id }, data: { deletedAt: null } });
}

/** What a branch offers right now: active, not deleted, linked to the branch.
 *  The admin drawer, the Mini App drawer and the booking write all read this,
 *  so a hidden add-on can't be booked by a hand-written request either. */
export async function listBranchAddOns(branchId: bigint) {
  const rows = await prisma.addOn.findMany({
    where: {
      deletedAt: null,
      isActive: true,
      // The branch's "Offer add-ons" switch off = none (2026-11-21).
      branches: { some: { branchId, isActive: true, branch: { addOnsEnabled: true } } },
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  return map(rows, (a) => ({
    id: a.id,
    uuid: a.uuid,
    name: a.name,
    price: Number(a.price),
    couponApplicable: a.couponApplicable,
    priceUnit: a.priceUnit as AddOnPriceUnit,
    imageUrl: readStoredImage(a.image)?.url ?? null,
  })) satisfies AvailableAddOn[];
}
