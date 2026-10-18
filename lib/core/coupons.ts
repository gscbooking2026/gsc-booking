import { z } from "zod";
import { map } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { evaluateCoupon, type CouponRules } from "@/lib/core/coupon-rules";
import type { Prisma } from "@prisma/client";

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


/** A coupon cleared for redemption against a booking: which coupon, and how
 *  much it takes off. `discount` is already rounded to cents and clamped to the
 *  booking's subtotal by `evaluateCoupon`. */
export type ValidatedCoupon = {
  couponId: bigint;
  redeemCode: string;
  name: string;
  discountType: string;
  discountValue: number;
  discount: number;
};

export type CouponValidation =
  | ({ ok: true } & ValidatedCoupon)
  | { ok: false; reason: string };

/** A coupon's configuration, read before any transaction is open. */
export type CouponCandidate = {
  id: bigint;
  redeemCode: string;
  name: string;
  discountType: string;
  discountValue: number;
  rules: CouponRules;
};

/**
 * Looks a code up and flattens it into the rules `evaluateCoupon` judges.
 *
 * Deliberately *not* called inside the booking transaction: a coupon's dates,
 * status, branches and discount are configuration, not contended state, and the
 * booking transaction runs against a remote database where every extra round
 * trip it holds open eats into Prisma's interactive-transaction budget.
 */
export async function findCouponByCode(code: string): Promise<CouponCandidate | null> {
  const coupon = await prisma.coupon.findFirst({
    where: { redeemCode: code.trim().toUpperCase(), deletedAt: null },
    include: { branches: { where: { isActive: true } } },
  });
  if (!coupon) return null;
  return {
    id: coupon.id,
    redeemCode: coupon.redeemCode,
    name: coupon.name,
    discountType: coupon.discountType,
    discountValue: Number(coupon.discountValue),
    rules: {
      discountType: coupon.discountType,
      discountValue: Number(coupon.discountValue),
      maxUse: coupon.maxUse,
      usePerUser: coupon.usePerUser,
      validFrom: coupon.validFrom,
      validTo: coupon.validTo,
      status: coupon.status,
      isActive: coupon.isActive,
      branchIds: map(coupon.branches, (b) => b.branchId.toString()),
    },
  };
}

/**
 * How many times the coupon has been redeemed, in total and by this customer.
 *
 * One statement, because this is the only part of validation that has to happen
 * inside the booking transaction and every round trip there is held against the
 * transaction timeout. `FOR UPDATE` serialises concurrent redemptions of the
 * same coupon, so two bookings racing for the last use of a `maxUse` coupon
 * can't both pass a count that only one of them should — counting and then
 * inserting is otherwise a check-then-act both would win.
 *
 * Only active redemptions count: cancelling a booking deactivates its
 * redemption and hands the use back to the customer.
 */
export async function lockAndCountCouponUses(
  db: Prisma.TransactionClient,
  couponId: bigint,
  customerId: bigint,
): Promise<{ usesAllTime: number; usesByCustomer: number }> {
  const rows = await db.$queryRaw<{ all_time: bigint; by_customer: bigint }[]>`
    WITH locked AS (SELECT id FROM coupons WHERE id = ${couponId} FOR UPDATE)
    SELECT
      COUNT(r.id) FILTER (WHERE r.is_active) AS all_time,
      COUNT(r.id) FILTER (WHERE r.is_active AND r.customer_id = ${customerId}) AS by_customer
    FROM locked LEFT JOIN coupon_redemptions r ON r.coupon_id = locked.id
  `;
  return {
    usesAllTime: Number(rows[0]?.all_time ?? 0),
    usesByCustomer: Number(rows[0]?.by_customer ?? 0),
  };
}

/** Builds the result the booking path and the preview both hand back. */
export function applyCoupon(
  candidate: CouponCandidate,
  ctx: { branchId: bigint; subTotal: number; usesAllTime: number; usesByCustomer: number },
): CouponValidation {
  const result = evaluateCoupon(candidate.rules, {
    now: new Date(),
    branchId: ctx.branchId.toString(),
    subTotal: ctx.subTotal,
    usesAllTime: ctx.usesAllTime,
    usesByCustomer: ctx.usesByCustomer,
  });
  if (!result.ok) return result;
  return {
    ok: true,
    couponId: candidate.id,
    redeemCode: candidate.redeemCode,
    name: candidate.name,
    discountType: candidate.discountType,
    discountValue: candidate.discountValue,
    discount: result.discount,
  };
}

/**
 * The read-only half of the path ARCHITECTURE.md reserves this module for:
 * what a code *would* discount, for the Mini App's APPLY button. It takes no
 * lock and reserves nothing — the booking path re-runs the same rules under one
 * for the decision that actually counts.
 */
export async function validateCouponForBooking(params: {
  code: string;
  customerId: bigint;
  branchId: bigint;
  subTotal: number;
}): Promise<CouponValidation> {
  const candidate = await findCouponByCode(params.code);
  // An unknown code and a soft-deleted one read the same to the customer —
  // there is nothing useful they could do differently about either.
  if (!candidate) return { ok: false, reason: "That code isn't valid." };

  const [usesAllTime, usesByCustomer] = await Promise.all([
    prisma.couponRedemption.count({ where: { couponId: candidate.id, isActive: true } }),
    prisma.couponRedemption.count({
      where: { couponId: candidate.id, customerId: params.customerId, isActive: true },
    }),
  ]);

  return applyCoupon(candidate, { branchId: params.branchId, subTotal: params.subTotal, usesAllTime, usesByCustomer });
}
