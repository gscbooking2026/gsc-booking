/** The coupon redemption rules, as pure functions over already-fetched data.
 *
 *  Kept apart from `coupons.ts` (which owns the Prisma queries) so the rules
 *  ARCHITECTURE.md's booking flow names — "validate (valid dates, branch,
 *  max_use, use_per_user)" — can be unit-tested without a database, and so the
 *  customer preview endpoint and the booking write path provably share one
 *  copy of them rather than drifting apart. */

/** A coupon's rules, flattened out of the `Coupon` row + its `coupon_branches`. */
export type CouponRules = {
  discountType: string; // percent | fixed
  discountValue: number;
  maxUse: number | null; // null = unlimited
  usePerUser: number | null; // null = unlimited
  validFrom: Date;
  validTo: Date;
  status: string; // live | paused
  isActive: boolean;
  branchIds: string[];
};

/** What the coupon is being judged against: this booking, and this customer's
 *  history with it. Redemption counts are passed in rather than queried so the
 *  caller controls whether they were read inside the booking transaction. */
export type CouponContext = {
  now: Date;
  branchId: string;
  subTotal: number;
  usesAllTime: number;
  usesByCustomer: number;
};

/** `reason` is shown to the customer verbatim, so it explains what to do next
 *  rather than naming the rule that rejected it. */
export type CouponEvaluation =
  | { ok: true; discount: number }
  | { ok: false; reason: string };

/** Money is stored in Decimal(8,2) columns, so a discount that lands on a
 *  fraction of a cent has to be resolved before it reaches the database. */
function toCents(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** What a coupon takes off a subtotal: a percentage or a fixed amount, rounded
 *  to cents and never more than the subtotal — a discount larger than the
 *  booking would otherwise pay the customer to book. Pure; no eligibility
 *  checks (those are `evaluateCoupon`'s). */
export function couponDiscount(
  c: { discountType: string; discountValue: number },
  subTotal: number,
): number {
  const raw =
    c.discountType === "percent"
      ? (subTotal * c.discountValue) / 100
      : c.discountValue;
  return Math.min(toCents(raw), subTotal);
}

/**
 * Decides whether a coupon may be redeemed against a booking, and for how much.
 *
 * Checks run in the order ARCHITECTURE.md's booking-creation flow lists them,
 * stopping at the first failure. Only *active* redemptions should be counted in
 * `usesAllTime`/`usesByCustomer` — cancelling a booking deactivates its
 * redemption and hands the use back.
 */
export function evaluateCoupon(
  coupon: CouponRules,
  ctx: CouponContext,
): CouponEvaluation {
  if (!coupon.isActive || coupon.status !== "live") {
    return { ok: false, reason: "That code isn't available right now." };
  }
  if (ctx.now < coupon.validFrom) {
    return { ok: false, reason: "That code isn't active yet." };
  }

  if (ctx.now > coupon.validTo) {
    return { ok: false, reason: "That code has expired." };
  }
  // A coupon is offered at specific branches (the coupon_branches join table),
  // so a promo for one branch must not discount a booking at another.
  if (!coupon.branchIds.includes(ctx.branchId)) {
    return { ok: false, reason: "That code isn't valid at this branch." };
  }
  if (coupon.maxUse != null && ctx.usesAllTime >= coupon.maxUse) {
    return { ok: false, reason: "That code has been fully redeemed." };
  }
  if (coupon.usePerUser != null && ctx.usesByCustomer >= coupon.usePerUser) {
    return { ok: false, reason: "You've already used that code." };
  }

  return { ok: true, discount: couponDiscount(coupon, ctx.subTotal) };
}
