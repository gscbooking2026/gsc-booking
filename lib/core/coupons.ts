import { z } from "zod";
import { map } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";

export const DISCOUNT_TYPES = ["percent", "fixed"] as const;
export const COUPON_STATUSES = ["live", "paused"] as const;

export const couponInputSchema = z
  .object({
    redeemCode: z.string().trim().min(1, "Redeem code is required").max(255).toUpperCase(),
    name: z.string().trim().min(1, "Name is required").max(255),
    description: z.string().trim().max(500).optional().nullable(),
    discountType: z.enum(DISCOUNT_TYPES),
    discountValue: z.coerce.number().positive("Discount value must be greater than 0"),
    maxUse: z.coerce.number().int().positive().optional().nullable(),
    usePerUser: z.coerce.number().int().positive().optional().nullable(),
    validFrom: z.coerce.date(),
    validTo: z.coerce.date(),
    status: z.enum(COUPON_STATUSES),
    internalNote: z.string().trim().max(1000).optional().nullable().transform((v) => v || null),
    branchIds: z.array(z.string()).min(1, "Select at least one branch"),
  })
  .refine((data) => data.validTo > data.validFrom, {
    message: "Valid-to date must be after valid-from date",
    path: ["validTo"],
  })
  .refine((data) => data.discountType !== "percent" || data.discountValue <= 100, {
    message: "Percent discounts can't exceed 100",
    path: ["discountValue"],
  });

type CouponInput = z.infer<typeof couponInputSchema>;

export async function listCoupons() {
  const coupons = await prisma.coupon.findMany({
    where: { deletedAt: null },
    orderBy: { createdAt: "desc" },
    include: { branches: { include: { branch: true } } },
  });
  return withActorNames(coupons);
}

export function listDeletedCoupons() {
  return prisma.coupon.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    include: { branches: { include: { branch: true } } },
  });
}

export async function createCoupon(input: CouponInput, createdBy: bigint) {
  const { branchIds, ...rest } = input;
  return prisma.coupon.create({
    data: {
      ...rest,
      isActive: true,
      createdBy,
      branches: { create: map(branchIds, (branchId) => ({ branchId: BigInt(branchId), isActive: true })) },
    },
    include: { branches: { include: { branch: true } } },
  });
}

export async function updateCoupon(id: bigint, input: CouponInput, updatedBy: bigint) {
  const { branchIds, ...rest } = input;
  return prisma.$transaction(async (tx) => {
    await tx.couponBranch.deleteMany({ where: { couponId: id } });
    return tx.coupon.update({
      where: { id },
      data: {
        ...rest,
        updatedBy,
        branches: { create: map(branchIds, (branchId) => ({ branchId: BigInt(branchId), isActive: true })) },
      },
      include: { branches: { include: { branch: true } } },
    });
  });
}

export function deleteCoupon(id: bigint) {
  return prisma.coupon.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreCoupon(id: bigint) {
  return prisma.coupon.update({ where: { id }, data: { deletedAt: null } });
}
