import { z } from "zod";
import { compact, map, sum, sumBy, filter, find, includes, uniq } from "lodash-es";
import { prisma } from "@/lib/prisma";
import {
  ACTIVE_BOOKING_WHERE,
  MODIFICATIONS_SELECT,
  REPLACED_BOOKING_WHERE,
  bookingChainIdsTx,
  isReplaced,
  sessionSlots,
} from "./booking-versions";
import { hhmmToDate, dateToHHMM, floorToHour, venueWallClockToInstant } from "@/lib/time";
import {
  PRICING_MODES,
  RATE_TIERS,
  defaultRateTierForDate,
  rateForTier,
} from "@/lib/core/court-slots";
import {
  debitCustomerCreditTx,
  InsufficientCreditError,
  refundCustomerCreditTx,
} from "@/lib/core/customers";
import { refundAmountForCancellation } from "@/lib/core/refund-policy";
import {
  applyCoupon,
  findCouponByCode,
  lockAndCountCouponUses,
  validateCouponForBooking,
} from "@/lib/core/coupons";
import type { Prisma } from "@prisma/client";
import { roundToCents } from "./money";
import { splitDiscount } from "./multi-court";
import { creditAllOrNothing, splitForPayWith, type PayWith } from "./payment-split";
import { WALKIN_CUSTOMER_UUID } from "@/lib/walkin";
import { notifyBookingCancelled } from "@/lib/core/booking-notice";
import { listBranchAddOns } from "@/lib/core/add-ons";
import {
  MAX_ADD_ON_QUANTITY,
  bookingHoursOf,
  bookingPriceBreakdown,
  bookingTotalsWithAddOns,
  buildAddOnLines,
  couponBaseOfBooking,
  repriceAddOnLines,
  type AddOnLine,
} from "@/lib/core/add-on-rules";

export const BOOKING_STATUSES = [
  "pending",
  "unpaid",
  "paid",
  "completed",
  "cancelled",
  "expired",
  "failed",
  "modified",
] as const;

/** Every entry in `hours` is a 30-minute reservation unit, not a full clock hour —
 *  a booking for the 6:00 hour is `["18:00", "18:30"]`, not `["18:00"]`. This is what
 *  lets a session start or end on the half hour and lets two different customers
 *  split one clock hour between them. `CourtSlot` (the admin's rate/open-close
 *  config) stays hourly; each half-hour entry is priced against its containing
 *  hour's `CourtSlot` at half that hour's rate — see `priceBooking`. */
const HALF_HOUR_FRACTION = 0.5;

/**
 * Prisma's 5s default interactive-transaction budget is too tight for the
 * booking write path on a remote database: it holds one round trip per booked
 * half-hour plus the customer read, credit debit and ledger write, and this
 * deployment talks to a pooled Postgres in another region. Measured here, a
 * 3-hour booking's transaction averages ~2.5s and has been seen at ~4.6s, and a
 * coupon adds one more statement on top — close enough to 5s that bookings fail
 * with P2028 rather than anything the customer could act on. The work itself is
 * unchanged; only the ceiling moves, so a genuinely stuck transaction still
 * gives up rather than holding its slot lock indefinitely.
 */
export const BOOKING_TRANSACTION_OPTIONS = { timeout: 15_000, maxWait: 10_000 };

/** How long a pending ABA booking holds its court before the hold lapses and
 *  its slots are freed for someone else to take — see
 *  `expireStaleBookingHolds` in lib/core/payments.ts, which is what actually
 *  enforces this.
 *
 *  Currently equal to the booking payment's PayWay checkout lifetime
 *  (`BOOKING_PAYMENT_LIFETIME_MINUTES` in lib/core/payments.ts), so there is
 *  no settlement slack: a payment that lands after the checkout closes finds
 *  no live hold and is credited rather than booked. That path is handled
 *  (`settlePayment`'s credit branch, `CREDITED_ACTION_HOLD_EXPIRED`), so this
 *  is safe — it just means the credit outcome is the common one for a late
 *  payment rather than the rare one. Raising this above the lifetime restores
 *  the slack. */
export const BOOKING_HOLD_MINUTES = 3;
// The hold is measured from the booking's own `createdAt` (2026-10-13 —
// the `hold_expires_at` column it used to be stored in always equalled
// createdAt + this, and nothing ever moved it). `expireStaleBookingHolds`
// releases a `pending` booking once it is this old.

/** Staff walk-in booking — speed over completeness (per design review, Pass 3):
 * only customer + court/time are required. Payment is not collected here; the
 * booking is recorded unpaid and settled separately. A court slot can support
 * full-court pricing, per-person pricing, or both — which mode this particular
 * booking uses is the staff's explicit choice, not implied by the slot. */
/**
 * The payment methods staff can record against a walk-in, by `PaymentMethod.code`.
 *
 * A deliberate subset of the seeded methods, not all of them: `credits` and the
 * ABA-settled paths belong to the Mini App and are evidenced by real Payment /
 * CreditHistoryLog rows, so offering them here would let staff assert a
 * settlement that never happened. `card` and `bank` are seeded but the counter
 * doesn't take them today — add them here (and nowhere else) when it does.
 */
export const WALKIN_PAYMENT_METHOD_CODES = ["cash", "khqr"] as const;
export type WalkInPaymentMethodCode =
  (typeof WALKIN_PAYMENT_METHOD_CODES)[number];

/** The customer's stored credit balance, spendable at the counter.
 *
 *  Kept OUT of `WALKIN_PAYMENT_METHOD_CODES` rather than appended to it: that
 *  list means "money handed over at the desk", and it is what the remainder of
 *  a part-credit booking must be collected in. Credit is a different kind of
 *  thing — it is drawn from a balance this transaction debits, it is only
 *  available to a real customer record, and unlike cash it can run out
 *  mid-booking. The two lists are composed where a surface needs both. */
export const WALKIN_CREDIT_METHOD_CODE = "credits" as const;

/** Everything the walk-in drawer may record as *the* method on a booking. */
export const WALKIN_SETTLEMENT_METHOD_CODES = [
  ...WALKIN_PAYMENT_METHOD_CODES,
  WALKIN_CREDIT_METHOD_CODE,
] as const;
export type WalkInSettlementMethodCode =
  (typeof WALKIN_SETTLEMENT_METHOD_CODES)[number];

/** "Pay later" (2026-09-25): a phone booking saved unpaid. A request value
 *  only — never stored: the booking is written `unpaid` with no method (or,
 *  with credit, the credits method) and confirmed later by
 *  `confirmPendingBooking`. */
export const WALKIN_PAY_LATER_CODE = "pay_later" as const;

/**
 * A staff-made booking waiting to be paid at the desk ("Pay later"). Its own
 * status since 2026-10-01 — before, it was a `pending` row told apart by
 * `createdBy` and no hold expiry. `pending` now only ever means a Mini App
 * booking waiting for ABA, which is settled by its payment or expires; an
 * `unpaid` booking never expires and is settled by staff (Mark as Paid) or
 * cancelled.
 */
export function isUnpaidBooking(booking: { status: string }): boolean {
  return booking.status === "unpaid";
}

/** Where a booking came from (2026-10-05), stored on `bookings.source`. The
 *  Mini App always writes `mini_app`; staff pick one of
 *  `STAFF_BOOKING_SOURCES` in the walk-in drawer. */
export const BOOKING_SOURCES = ["mini_app", "walk_in", "phone_call"] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];
export const STAFF_BOOKING_SOURCES = ["walk_in", "phone_call"] as const;
export type StaffBookingSource = (typeof STAFF_BOOKING_SOURCES)[number];

export const walkInBookingInputSchema = z.object({
  courtId: z.string().min(1, "Court is required"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
  hours: z
    .array(
      z
        .string()
        .regex(
          /^\d{2}:(00|30)$/,
          "Sessions start and end on the hour or half hour",
        ),
    )
    .min(1, "Select at least one half-hour block"),
  pricingMode: z.enum(PRICING_MODES),
  rateTier: z.enum(RATE_TIERS).optional(),
  customerId: z.string().min(1, "Select a customer"),
  peopleCount: z.coerce.number().int().positive().default(1),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  // Optional on the shared schema so the admin walk-in drawer can start sending
  // one without a second definition of what a promo code is. Only the Mini App
  // collects it today.
  redeemCode: z.string().trim().toUpperCase().max(255).optional().nullable(),
  // How the walk-in was settled at the counter. Optional so an edit of an old
  // booking (or of a Mini App booking) can leave it unrecorded rather than
  // being forced to invent one — see `paymentMethodIdForCode`.
  paymentMethod: z
    .enum([...WALKIN_SETTLEMENT_METHOD_CODES, WALKIN_PAY_LATER_CODE])
    .optional()
    .nullable(),
  // Which counter method covers the part of a `credits` booking the balance
  // couldn't. Never `credits` itself — a remainder is by definition what credit
  // did not cover, so offering it here would describe a booking paid twice over
  // by the same balance. Ignored unless the booking actually splits.
  remainderPaymentMethod: z
    .enum([...WALKIN_PAYMENT_METHOD_CODES, WALKIN_PAY_LATER_CODE])
    .optional()
    .nullable(),
  // Legacy (2026-09-25 amount field): credit is all-or-nothing since
  // 2026-10-02, so this is accepted only when it equals the full amount due
  // (see `counterCreditSpend`). The drawer no longer sends it. Ignored unless
  // the booking is paid with credit.
  creditAmount: z.number().optional().nullable(),
  // The bank/terminal transaction id for a KHQR (or other referenced) counter
  // payment. Always optional — cash has none, and a staff member who hasn't got
  // the receipt in hand must still be able to save the booking — and never
  // validated against a format: the string comes off whatever terminal the
  // branch uses, so any shape check here would reject a real reference.
  paymentReference: z.string().trim().max(255).optional().nullable(),
  // Walk-in or phone call (2026-10-05). Optional so an older client that
  // doesn't send it still saves: a new staff booking defaults to walk_in and
  // an edit keeps what the booking had. Never mini_app — only the Mini App
  // path writes that, and staff can't relabel one.
  source: z.enum(STAFF_BOOKING_SOURCES).optional().nullable(),
  // Add-on services (2026-11-18): which add-ons and how many — never a price;
  // the server prices them from the branch's current list (`resolveAddOns`).
  addOns: z
    .array(
      z.object({
        addOnId: z.string().regex(/^\d+$/, "Invalid add-on"),
        quantity: z.coerce.number().int().min(1).max(MAX_ADD_ON_QUANTITY),
      }),
    )
    .max(50)
    .optional(),
});

export type WalkInBookingInput = z.infer<typeof walkInBookingInputSchema>;

export class BookingError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Whether the court type is open during this half-hour block — `CourtSlot` stays
 *  hourly, so a block's containing clock hour is what's actually looked up; both
 *  halves of an hour share the same slot row. */
function isHourOpen(
  tx: Prisma.TransactionClient,
  courtTypeId: bigint,
  hour: string,
) {
  return tx.courtSlot.findFirst({
    where: {
      courtTypeId,
      isActive: true,
      status: "open",
      hour: hhmmToDate(floorToHour(hour)),
    },
  });
}

type PricedCourt = {
  id: bigint;
  courtTypeId: bigint;
  branchId: bigint;
  status: string;
};

/**
 * Resolves a court + date + hours into the slot rows and subtotal a booking is
 * made of, and refuses anything the schedule doesn't allow. Create and edit both
 * go through here: an edited booking has to clear exactly the checks a new one
 * does, and a second copy of these rules is how the two surfaces drift apart.
 */
type PricingInput = Pick<
  WalkInBookingInput,
  "date" | "hours" | "pricingMode" | "peopleCount" | "rateTier"
>;

export async function priceBooking(input: PricingInput, court: PricedCourt) {
  const date = new Date(`${input.date}T00:00:00.000Z`);
  const pricingMode = input.pricingMode;
  const rateTier = input.rateTier ?? defaultRateTierForDate(date);
  const modeLabel = pricingMode === "per_person" ? "per-person" : "full-court";

  // Each half-hour block carries its own price, resolved from its containing hour's
  // slot rather than once for the whole booking — peak and off-peak hours can differ,
  // and two half-hour blocks in the same hour resolve to the same slot/rate.
  const resolved = await Promise.all(
    map(input.hours, async (hour) => {
      const slot = await isHourOpen(prisma, court.courtTypeId, hour);
      if (!slot)
        throw new BookingError(`${hour} isn't open for this court type.`, 422);
      const rate = rateForTier(slot, rateTier, pricingMode);
      if (rate == null)
        throw new BookingError(
          `${hour} doesn't offer ${modeLabel} pricing.`,
          422,
        );
      return { hour, slot, rate };
    }),
  );

  // Individual hours can be taken out of service from the Court Availability grid
  // without the whole court going to `maintenance` status, so the court's own
  // status check doesn't cover them.
  const blocked = await prisma.courtSlotBlock.findFirst({
    where: {
      courtId: court.id,
      slotDate: date,
      hour: { in: map(input.hours, hhmmToDate) },
    },
  });
  if (blocked) {
    throw new BookingError(
      `${dateToHHMM(blocked.hour)} is blocked for maintenance.`,
      409,
    );
  }

  // Each entry in `input.hours` is a 30-minute block, so it costs half its hour's
  // rate — a full clock hour is two entries, each billed at half, summing to the
  // hour's full rate.
  const perSlotAmount = (rate: Prisma.Decimal) =>
    (pricingMode === "per_person"
      ? Number(rate) * input.peopleCount
      : Number(rate)) * HALF_HOUR_FRACTION;

  return {
    rateTier,
    pricingMode,
    subTotal: sumBy(resolved, (r) => perSlotAmount(r.rate)),
    slots: map(resolved, ({ hour, slot, rate }) => ({
      courtSlotId: slot.id,
      courtId: court.id,
      slotDate: date,
      hour: hhmmToDate(hour),
      rate,
      amount: perSlotAmount(rate),
    })),
  };
}

/**
 * Turns the method code the drawer sends into the `payment_methods` row id the
 * booking stores, or null when staff recorded no method.
 *
 * Read outside the booking transaction on purpose: a payment method is
 * configuration, not contended state, and this transaction runs against a
 * remote database where every round trip it holds open counts against Prisma's
 * interactive-transaction timeout (see BOOKING_TRANSACTION_OPTIONS).
 *
 * `findUnique` rather than `findUniqueOrThrow`: a missing row is a deployment
 * problem, and P2025 would surface to staff as a bare 500 with no hint of what
 * to fix. The 422 below says which code is missing instead.
 */
async function paymentMethodIdForCode(code: string | null | undefined) {
  // Pay later records no method: nothing has been paid yet.
  if (!code || code === WALKIN_PAY_LATER_CODE) return null;
  const method = await prisma.paymentMethod.findUnique({ where: { code } });
  if (!method)
    throw new BookingError(`Payment method "${code}" isn't configured.`, 422);
  return method.id;
}

/**
 * The shared write path for both a customer's Mini App booking and a staff
 * walk-in booking — the exact logic ARCHITECTURE.md calls out as needing to
 * live once (lib/core/bookings.ts), not duplicated per surface. Only auth,
 * validation strictness, and `source` differ between callers.
 */
/** Credit at the counter, under the same all-or-nothing rule as the Mini App
 *  (client, 2026-10-02): it pays the whole amount due or none of it. A short
 *  balance is refused rather than split with cash/KHQR — staff turn credit
 *  off and take the full amount. A 422, like the other counter-credit
 *  refusals below. `requested` is only accepted when it is that full amount. */
function counterCreditSpend(
  total: number,
  balance: number,
  requested: number | null | undefined,
): { creditApplied: number; bankDue: number } {
  const result = creditAllOrNothing(total, balance);
  if (result.bankDue > 0) {
    throw new BookingError(
      `Not enough credit — the customer's balance (${formatUsd(balance)}) doesn't cover ${formatUsd(total)}. Take the full amount by cash or KHQR instead.`,
      422,
    );
  }
  if (requested != null && roundToCents(requested) !== result.creditApplied) {
    throw new BookingError(
      "Credit pays the whole booking or none of it.",
      422,
    );
  }
  return result;
}

/** `splitForPayWith`, refusing "credits" on a short balance with a 422 —
 *  the balance is re-read inside the transaction, so it can have dropped
 *  since the payment step showed the customer it was enough. */
function miniAppSplit(
  total: number,
  balance: number,
  payWith: PayWith | undefined,
): { creditApplied: number; bankDue: number } {
  const split = splitForPayWith(total, balance, payWith);
  if (!split) {
    throw new BookingError(
      `Not enough credits — your balance (${formatUsd(balance)}) doesn't cover ${formatUsd(total)}. Pay with KHQR instead.`,
      422,
    );
  }
  return split;
}

function formatUsd(amount: number): string {
  return `$${(Number.isFinite(amount) ? Math.max(0, amount) : 0).toFixed(2)}`;
}

/**
 * Prices the picked add-ons from what the court's branch offers right now, and
 * folds them into the court's subtotal. `couponBase` is what a coupon may
 * discount: the court plus the add-ons marked coupon-applicable (2026-11-18).
 * `bookingHours` prices the per-hour ones. Read outside any transaction — an
 * add-on is configuration, like a coupon.
 */
async function resolveAddOns(
  branchId: bigint,
  picks: WalkInBookingInput["addOns"],
  courtSubTotal: number,
  bookingHours: number,
): Promise<{ lines: AddOnLine[]; subTotal: number; couponBase: number }> {
  if (!picks || picks.length === 0) {
    return { lines: [], subTotal: courtSubTotal, couponBase: courtSubTotal };
  }
  const built = buildAddOnLines(picks, await listBranchAddOns(branchId), bookingHours);
  if (!built.ok) throw new BookingError(built.reason, 422);
  const { subTotal, couponBase } = bookingTotalsWithAddOns(courtSubTotal, built.lines);
  return { lines: built.lines, subTotal, couponBase };
}

/** `booking_add_ons` rows for a nested create. */
function addOnRows(lines: AddOnLine[]) {
  return map(lines, (l) => ({
    addOnId: l.addOnId,
    name: l.name,
    price: l.price,
    quantity: l.quantity,
    amount: l.amount,
    couponApplicable: l.couponApplicable,
    priceUnit: l.priceUnit,
    hours: l.hours,
  }));
}

/**
 * The courts one checkout books (2026-12-04, multi-court), in the order the
 * Mini App lists them — `code`, as `getLiveCourtsSnapshot` sorts them (one
 * branch, so its branch-name key never decides). The first one gets the lower
 * booking number, the add-ons and the coupon redemption.
 */
async function loadCheckoutCourts(
  courtIds: string[],
  pricingMode: WalkInBookingInput["pricingMode"],
) {
  const courts = await prisma.court.findMany({
    where: { id: { in: map(courtIds, (id) => BigInt(id)) } },
    include: { courtType: true },
    orderBy: { code: "asc" },
  });
  for (const id of courtIds) {
    const court = find(courts, (c) => c.id === BigInt(id));
    // A deleted or unlisted court is gone from every picker; this stops a
    // request that names one directly.
    if (!court || court.deletedAt || !court.isActive)
      throw new BookingError("Court not found.", 404);
    if (court.status !== "active")
      throw new BookingError("This court is under maintenance.", 409);
  }
  const [first] = courts;
  if (
    courts.some(
      (c) => c.branchId !== first.branchId || c.courtTypeId !== first.courtTypeId,
    )
  )
    throw new BookingError("All courts must be the same court type.", 422);
  if (pricingMode === "per_person" && courts.length > 1)
    throw new BookingError("Per-person pricing is for one court only.", 422);
  return courts;
}

export async function createWalkInBooking(
  input: WalkInBookingInput & { courtIds?: string[] },
  createdById: bigint | null,
  options?: {
    /** Credit pays the ENTIRE total, or the balance guard refuses the booking.
     *  The Mini App's credits path depends on this all-or-nothing meaning. */
    debitCreditFromCustomer?: boolean;
    /** ABA: hold the court, settle later. */
    holdForPayment?: boolean;
    /** Staff walk-in paid with the customer's credit at the desk: credit pays
     *  what it can and staff collect the rest in person, right now. Separate
     *  from `debitCreditFromCustomer` precisely because partial payment is
     *  acceptable here and unacceptable there. */
    counterSplitWithCredit?: boolean;
    /** Staff "Pay later" (2026-09-25): save the booking `unpaid` with no hold
     *  expiry, to be confirmed by `confirmPendingBooking` when the customer
     *  pays. With `counterSplitWithCredit`, the credit is spent now and only
     *  the remainder waits — unless the credit covers it all, which confirms. */
    payLater?: boolean;
    /** Mini App: record the booking's method from the waterfall — `khqr` when
     *  the bank covers any of it, `credits` when the balance covers it all —
     *  so the admin drawer shows how it was paid rather than nothing. */
    recordMethodFromWaterfall?: boolean;
    /** Mini App (2026-11-20): the customer's own note, saved as typed. */
    customerNote?: string | null;
    /** Mini App: the customer's pick on the payment step — see
     *  `splitForPayWith`. Only read alongside `holdForPayment`. */
    payWith?: PayWith;
  },
) {
  // One booking per court (2026-12-04, multi-court). Staff always book one.
  const courts = await loadCheckoutCourts(
    input.courtIds ?? [input.courtId],
    input.pricingMode,
  );
  const court = courts[0];

  const pricedCourts = await Promise.all(
    map(courts, (c) => priceBooking(input, c)),
  );
  // Same date, hours and mode on every court, so the same tier and mode.
  const { rateTier, pricingMode } = pricedCourts[0];
  // Add-ons go on the first booking only; every other court's subtotal and
  // coupon base is its own court price.
  const firstWithAddOns = await resolveAddOns(
    court.branchId,
    input.addOns,
    pricedCourts[0].subTotal,
    bookingHoursOf(input.hours.length),
  );
  const addOnLines = firstWithAddOns.lines;
  const subTotals = map(pricedCourts, (p, i) =>
    i === 0 ? firstWithAddOns.subTotal : p.subTotal,
  );
  const couponBases = map(pricedCourts, (p, i) =>
    i === 0 ? firstWithAddOns.couponBase : p.subTotal,
  );

  // Read outside the transaction: a coupon's dates, status, branches and
  // discount are configuration rather than contended state, and this booking
  // transaction runs against a remote database where every round trip it holds
  // open counts against Prisma's interactive-transaction timeout.
  const candidate = input.redeemCode
    ? await findCouponByCode(input.redeemCode)
    : null;
  if (input.redeemCode && !candidate)
    throw new BookingError("That code isn't valid.", 422);

  const paymentMethodId = await paymentMethodIdForCode(input.paymentMethod);

  try {
    return await withBookingNos(courts.length, (nos) =>
      prisma.$transaction(async (tx) => {
        const customer = await tx.customer.findUniqueOrThrow({
          where: { id: BigInt(input.customerId) },
        });

        // Re-judged here rather than trusting the preview the customer was
        // shown: a `maxUse` coupon's last use can be taken between them tapping
        // APPLY and tapping CONFIRM, and nothing stops a hand-written request
        // from sending a code that was never previewed at all. Only the usage
        // counts need the transaction — they are the contended part — so this
        // costs one statement, taken under a row lock on the coupon.
        let couponId: bigint | null = null;
        let discountTotal = 0;
        if (candidate) {
          const uses = await lockAndCountCouponUses(
            tx,
            candidate.id,
            customer.id,
          );
          const applied = applyCoupon(candidate, {
            branchId: court.branchId,
            // Court + coupon-applicable add-ons only (2026-11-18), over the
            // whole checkout (2026-12-04): one code, judged once.
            subTotal: roundToCents(sum(couponBases)),
            ...uses,
          });
          if (!applied.ok) throw new BookingError(applied.reason, 422);
          couponId = applied.couponId;
          discountTotal = applied.discount;
        }
        // Each booking takes its share of the discount, by coupon base.
        const discounts = splitDiscount(discountTotal, couponBases);
        const totals = map(subTotals, (s, i) => roundToCents(s - discounts[i]));
        // The checkout total: what credit or the bank pays for all of them.
        const total = roundToCents(sum(totals));

        // Read inside the transaction, from the row this booking is about to
        // be judged against — never from the preview the customer was shown
        // on the payment step, which can be minutes stale.
        const { creditApplied, bankDue } = options?.counterSplitWithCredit
          ? // Staff at the desk: the amount they chose, or — with none —
            // whatever the balance covers. Refused here, inside the
            // transaction, if it isn't a sane amount for THIS balance.
            counterCreditSpend(
              total,
              Number(customer.creditBalance),
              input.creditAmount,
            )
          : options?.holdForPayment
            ? // Mini App: credit pays the whole total or none of it — a short
              // balance is left alone and ABA takes everything (client rule,
              // 2026-10-02), so this path never writes a split. The customer's
              // own pick (2026-10-05) can turn credit off, never on short.
              miniAppSplit(total, Number(customer.creditBalance), options.payWith)
            : // No hold means no bank half at all, so `bankDue` is 0 either way —
              // but the credit half is the whole total ONLY when this booking
              // actually debits credit. A staff walk-in is settled in person at
              // the desk (cash/card) and debits nothing, and reporting
              // `creditApplied: total` for it told every caller that the
              // customer's credits had paid for a booking they never touched.
              { creditApplied: options?.debitCreditFromCustomer ? total : 0, bankDue: 0 };

        // The seeded placeholder stands in for every anonymous guest, so its
        // balance belongs to nobody in particular — spending it would let one
        // guest's top-up pay for the next guest's court, with no ledger anyone
        // could dispute. Enforced here rather than only in the drawer: this is
        // a money path, and a hand-written request must not be able to reach
        // it by omitting the UI.
        if (
          options?.counterSplitWithCredit &&
          customer.uuid === WALKIN_CUSTOMER_UUID
        ) {
          throw new BookingError(
            "Pick a real customer to pay with credit.",
            422,
          );
        }
        // Credit that contributes nothing is not a payment method. Without
        // this, saving a `credits` booking for a customer with an empty balance
        // would record a $0 credit payment and quietly leave the entire
        // total owed at the desk with nothing saying so.
        if (options?.counterSplitWithCredit && creditApplied <= 0) {
          throw new BookingError(
            "This customer has no credit balance to pay with.",
            422,
          );
        }
        // A remainder with no method chosen would be money collected and
        // attributed to nothing — the booking's method has nothing to name,
        // and the day's cash-vs-KHQR reconciliation silently loses it. Refused
        // rather than defaulted to cash: which drawer the money went into is a
        // fact about the world, not one this function may invent.
        if (
          options?.counterSplitWithCredit &&
          bankDue > 0 &&
          !input.remainderPaymentMethod
        ) {
          throw new BookingError(
            "Choose how the remaining balance is collected.",
            422,
          );
        }

        // I5: a coupon can take `total` to 0. ABA will not accept an
        // `amount: "0.00"` checkout — PayWay rejects it — but by the time
        // that would happen the booking already exists and is holding the
        // court, so the customer's retry collides with their own hold (a 409
        // "That slot was just taken"), the court stays blocked for the rest
        // of the hold window, and the coupon use is burned for nothing. A
        // zero-value ABA checkout is never correct, so a $0 booking always
        // takes the credits path instead — confirmed immediately, debiting
        // $0 (always succeeds; a debit can never fail on a non-negative
        // balance) — regardless of which method was actually chosen. This
        // only ever sends MORE bookings down the credits path than before;
        // it changes nothing for a booking with any positive total. Gating on
        // `bankDue > 0` rather than `total > 0` subsumes this: a coupon
        // covering the whole booking gives `bankDue === 0` too, so it takes
        // the same $0-debit credits path.
        const holdForPayment = Boolean(options?.holdForPayment) && bankDue > 0;
        // Staff "Pay later": unpaid until Mark as Paid — except when credit
        // already covers the whole booking, which leaves nothing to collect.
        // `unpaid`, not `pending`, so the ABA hold sweep never releases it.
        const staffPending =
          Boolean(options?.payLater) &&
          !(options?.counterSplitWithCredit && bankDue === 0);
        const debitCreditFromCustomer =
          Boolean(options?.debitCreditFromCustomer) ||
          (Boolean(options?.holdForPayment) && bankDue === 0) ||
          // A counter split always debits, remainder or not: unlike the ABA
          // path there is no "customer walks away and never returns" window to
          // protect against — staff are standing at the desk with the rest of
          // the money in hand, and the booking confirms in this same
          // transaction. Deferring the debit would leave credit promised
          // against a booking nothing would ever come back to settle.
          Boolean(options?.counterSplitWithCredit);

        // A split's credit part is its ledger debit, so the booking records
        // the method of the rest: KHQR for a Mini App split, the counter
        // method staff picked, or none yet for a Pay later remainder.
        const splitRemainderCode = options?.counterSplitWithCredit && bankDue > 0
          ? input.remainderPaymentMethod!
          : null;
        const recordedMethodId = options?.recordMethodFromWaterfall
          ? (
              await tx.paymentMethod.findUniqueOrThrow({
                where: {
                  code: bankDue > 0 ? "khqr" : WALKIN_CREDIT_METHOD_CODE,
                },
              })
            ).id
          : splitRemainderCode === WALKIN_PAY_LATER_CODE
            ? null
            : splitRemainderCode
              ? (
                  await tx.paymentMethod.findUniqueOrThrow({
                    where: { code: splitRemainderCode },
                  })
                ).id
              : paymentMethodId;

        // In court order, so the first court gets the lower number. Created
        // one at a time: they share one transaction, and a taken slot on any
        // court rolls them all back. Each booking's slots go in as one INSERT
        // (createMany) to keep a big group's transaction short.
        const bookings = [];
        for (const [i, c] of courts.entries()) {
          // The first booking carries the add-ons (2026-12-04, multi-court).
          const lines = i === 0 ? addOnLines : [];
          // The court / add-ons split of the same money (2026-11-26).
          const price = bookingPriceBreakdown(pricedCourts[i].subTotal, lines, discounts[i]);
          const booking = await tx.booking.create({
            data: {
              // An ABA booking gets its number once paid (settlePayment), so a
              // payment that never comes doesn't use one up (2026-12-16).
              no: holdForPayment ? null : nos[i],
              branchId: c.branchId,
              customerId: customer.id,
              courtId: c.id,
              couponId,
              paymentMethodId: recordedMethodId,
              pricingMode,
              rateTier,
              peopleCount: input.peopleCount,
              billedPeople: pricingMode === "per_person" ? input.peopleCount : 1,
              subTotal: subTotals[i],
              discountTotal: discounts[i],
              total: totals[i],
              bookingAmount: price.bookingAmount,
              addOnsAmount: price.addOnsAmount,
              bookingDiscount: price.bookingDiscount,
              addOnsDiscount: price.addOnsDiscount,
              bookingTotal: price.bookingTotal,
              addOnsTotal: price.addOnsTotal,
              // ABA cannot settle instantly — the customer leaves for the ABA
              // app and returns minutes later — so a booking paid that way
              // holds its court (`pending`, for BOOKING_HOLD_MINUTES from
              // `createdAt`) rather than
              // confirming immediately the way a credit debit (below), which
              // settles in the same transaction, can. `expireStaleBookingHolds`
              // (lib/core/payments.ts) is what releases the hold if it lapses;
              // `settlePayment`'s nested booking claim is what confirms it.
              status: holdForPayment
                ? "pending"
                : staffPending
                  ? "unpaid"
                  : "paid",
              paymentReference: input.paymentReference || null,
              internalNote: input.internalNote || null,
              customerNote: options?.customerNote || null,
              // No staff user means the Mini App made it (createCustomerBooking
              // passes null) — the same rule the board used before this column.
              source: createdById == null ? "mini_app" : (input.source ?? "walk_in"),
              createdBy: createdById,
              bookingSlots: { createMany: { data: pricedCourts[i].slots } },
              bookingAddOns: { create: addOnRows(lines) },
            },
            include: {
              bookingSlots: true,
              customer: true,
              court: { include: { branch: true } },
            },
          });
          bookings.push(booking);
        }

        // The redemption row is what enforces `maxUse`/`usePerUser` next time
        // and what the admin coupon-usage report counts. One per checkout, on
        // the first booking, for the whole discount: a 2-court checkout uses
        // the code once.
        if (couponId) {
          await tx.couponRedemption.create({
            data: {
              couponId,
              bookingId: bookings[0].id,
              customerId: customer.id,
              discountAmount: discountTotal,
              isActive: true,
            },
          });
        }

        // Paying with credit is a customer-only concept for now (walk-ins are
        // settled in person, cash/card) — debited here, inside the same
        // transaction as the booking insert, so a declined debit rolls the
        // booking back too rather than leaving an unpaid confirmed booking.
        if (debitCreditFromCustomer) {
          // `creditApplied`, not `total`. They are the same number on every
          // path that reaches here except the counter split, where the balance
          // deliberately covers only part of the booking — debiting `total`
          // there would trip the balance guard and refuse a booking staff are
          // about to collect the remainder for in cash.
          // A multi-court checkout (always all-or-nothing, so `creditApplied`
          // is the sum of the totals) writes one debit per booking, for that
          // booking's total, so each can be refunded on its own.
          for (const [i, booking] of bookings.entries()) {
            await debitCustomerCreditTx(
              tx,
              customer.id,
              bookings.length === 1 ? creditApplied : totals[i],
              { action: "Booking payment", bookingId: booking.id },
            );
          }
        }

        // The first booking's fields, as single-court callers read them, plus
        // every booking (in court order) and the checkout's split.
        return { ...bookings[0], bookings, creditApplied, bankDue };
      }, BOOKING_TRANSACTION_OPTIONS),
    );
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      // With several courts (2026-12-04), say which one went: whichever of
      // them now holds one of these half-hours. Read after the rollback, so
      // it is someone else's booking, never this checkout's own.
      const taken =
        courts.length > 1 && !isBookingNoConflict(e)
          ? await prisma.bookingSlot.findFirst({
              where: {
                courtId: { in: map(courts, (c) => c.id) },
                slotDate: new Date(`${input.date}T00:00:00.000Z`),
                hour: { in: map(input.hours, hhmmToDate) },
              },
              select: { courtId: true },
            })
          : null;
      const takenCourt = taken && find(courts, (c) => c.id === taken.courtId);
      throw new BookingError(
        takenCourt
          ? `${takenCourt.code} was just taken — pick another time.`
          : "That slot was just taken — pick another.",
        409,
      );
    }
    // Matched by type, never by message: money code must not decide anything
    // by string comparison. `InsufficientCreditError` (lib/core/customers.ts)
    // exists precisely so a reword of the text cannot silently stop this
    // mapping, and so an unrelated failure that happens to carry the same
    // text is never laundered into a customer-facing 402.
    if (e instanceof InsufficientCreditError) {
      throw new BookingError("Insufficient credit balance.", 402);
    }
    throw e;
  }
}

/**
 * Customer self-service booking from the Mini App. Same write path as a staff
 * walk-in — ARCHITECTURE.md's rule is that this logic lives once — and differs
 * only where the two surfaces genuinely differ:
 *
 * - the customer comes from the verified Telegram session, never the request body;
 * - `internalNote` is staff-only and is not accepted here at all;
 * - `rateTier` isn't accepted either: holiday pricing is a deliberate staff call,
 *   so a customer's booking always takes the tier the date implies;
 * - `createdBy` is null — no staff user created it.
 */
export const customerBookingInputSchema = walkInBookingInputSchema
  .omit({
    courtId: true,
    customerId: true,
    internalNote: true,
    rateTier: true,
    source: true,
    paymentMethod: true,
    remainderPaymentMethod: true,
    paymentReference: true,
  })
  .extend({
    // What the customer typed on the summary step (2026-11-20), optional.
    customerNote: z.string().trim().max(100).optional().nullable(),
    // Every court the checkout books, one booking each (2026-12-04) — sent
    // even for one court. No cap.
    courtIds: z
      .array(z.string().min(1))
      .min(1)
      .refine((ids) => new Set(ids).size === ids.length, "Pick each court once"),
  });

export type CustomerBookingInput = z.infer<typeof customerBookingInputSchema>;

export function createCustomerBooking(
  input: CustomerBookingInput,
  customerId: bigint,
  options?: { paymentMethod?: "credits" | "aba"; payWith?: PayWith },
) {
  // Default (absent, or explicitly "credits") is today's exact behaviour:
  // debit credit and confirm in one transaction. "aba" instead holds the
  // court — see the `holdForPayment` branch above — and debits nothing;
  // the customer pays via lib/core/payments.ts' createBookingPayment
  // instead, and the hold is what stands in for payment until that settles.
  const holdForPayment = options?.paymentMethod === "aba";
  const { customerNote, ...bookingInput } = input;
  return createWalkInBooking(
    {
      ...bookingInput,
      // The walk-in input names one court; `courtIds` is what is booked.
      courtId: input.courtIds[0],
      customerId: customerId.toString(),
      internalNote: null,
      // Not chosen by the customer — `recordMethodFromWaterfall` sets it from
      // what the waterfall actually billed (khqr or credits).
      paymentMethod: null,
      paymentReference: null,
    },
    null,
    holdForPayment
      ? {
          holdForPayment: true,
          recordMethodFromWaterfall: true,
          payWith: options?.payWith,
          customerNote,
        }
      : {
          debitCreditFromCustomer: true,
          recordMethodFromWaterfall: true,
          customerNote,
        },
  );
}

/**
 * Read-only price preview behind the Mini App's promo-code APPLY button.
 *
 * Prices the customer's current selection server-side instead of accepting a
 * subtotal from the client, so a promo quote can't be talked into discounting a
 * price the booking never had. Nothing is written and no use is held — the
 * coupon is validated again, for real and under a row lock, when the booking is
 * actually created.
 */
async function quoteBooking(
  input: Omit<CustomerBookingInput, "courtIds"> & {
    courtId: string;
    courtIds?: string[];
    rateTier?: WalkInBookingInput["rateTier"];
  },
  customerId: bigint,
) {
  // Priced the way createWalkInBooking books them (2026-12-04, multi-court):
  // each court on its own, the add-ons on the first.
  const courts = await loadCheckoutCourts(
    input.courtIds ?? [input.courtId],
    input.pricingMode,
  );
  const court = courts[0];

  const pricedCourts = await Promise.all(
    map(courts, (c) => priceBooking(input, c)),
  );
  const first = await resolveAddOns(
    court.branchId,
    input.addOns,
    pricedCourts[0].subTotal,
    bookingHoursOf(input.hours.length),
  );
  const addOnLines = first.lines;
  const otherCourts = sumBy(pricedCourts.slice(1), (p) => p.subTotal);
  // Checkout totals: every court, plus the first one's add-ons.
  const subTotal = roundToCents(first.subTotal + otherCourts);
  const couponBase = roundToCents(first.couponBase + otherCourts);
  // One line per court, in court order: its court price, add-ons apart.
  const courtLines = map(courts, (c, i) => ({
    courtId: c.id.toString(),
    code: c.code,
    subTotal: pricedCourts[i].subTotal,
  }));
  const addOns = map(addOnLines, (l) => ({
    addOnId: l.addOnId.toString(),
    name: l.name,
    price: l.price,
    quantity: l.quantity,
    amount: l.amount,
    priceUnit: l.priceUnit,
    hours: l.hours,
  }));

  // Preview only — never a reservation, so this never writes and never debits.
  // The balance is read again inside the booking transaction (Task 4), and
  // that read is the one that decides; this one only informs what the
  // customer is shown before they commit.
  const customer = await prisma.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { creditBalance: true },
  });
  const balance = Number(customer.creditBalance);

  if (!input.redeemCode) {
    return {
      subTotal,
      addOns,
      courts: courtLines,
      discount: 0,
      total: subTotal,
      coupon: null,
      ...creditAllOrNothing(subTotal, balance),
    };
  }

  const applied = await validateCouponForBooking({
    code: input.redeemCode,
    customerId,
    branchId: court.branchId,
    subTotal: couponBase,
  });
  if (!applied.ok) throw new BookingError(applied.reason, 422);

  const total = roundToCents(subTotal - applied.discount);

  return {
    subTotal,
    addOns,
    courts: courtLines,
    discount: applied.discount,
    total,
    coupon: {
      redeemCode: applied.redeemCode,
      name: applied.name,
      discountType: applied.discountType,
      discountValue: applied.discountValue,
    },
    // The split is taken against the DISCOUNTED total, not the subtotal —
    // quoting credit against a price the booking will never be charged would
    // overstate what the balance covers.
    ...creditAllOrNothing(total, balance),
  };
}

export function quoteCustomerBooking(
  input: CustomerBookingInput,
  customerId: bigint,
) {
  // A customer's booking always takes the tier its date implies — holiday
  // pricing is a staff call, same as in createCustomerBooking.
  return quoteBooking({ ...input, courtId: input.courtIds[0], rateTier: undefined }, customerId);
}

/**
 * Read-only price preview behind the admin walk-in drawer's promo-code APPLY
 * button — the staff-side twin of `quoteCustomerBooking`.
 *
 * Shares one copy of the rate card and the coupon rules with the Mini App, so
 * a code cannot be worth one thing at the counter and another in the app. It
 * differs only where the two surfaces genuinely do: staff name the customer
 * (rather than it coming from a session) and may override the rate tier to
 * holiday, which the customer path deliberately cannot.
 *
 * Nothing is written and no use is reserved. The coupon is validated again,
 * under a row lock, when the booking is actually created — that is the check
 * that decides.
 */
export function quoteWalkInBooking(input: WalkInBookingInput) {
  return quoteBooking(input, BigInt(input.customerId));
}

/** Everything the Mini App's booking list, card and ticket read. */
const CUSTOMER_BOOKING_INCLUDE = {
  court: {
    include: {
      branch: true,
      courtType: true,
      sports: { where: { isActive: true }, include: { sport: true } },
    },
  },
  bookingSlots: { orderBy: { hour: "asc" } },
  // Add-on lines (2026-11-18), shown on the ticket under the court line.
  bookingAddOns: {
    orderBy: { id: "asc" },
    select: { addOnId: true, price: true, name: true, quantity: true, amount: true, priceUnit: true, hours: true },
  },
  // For the booking's ticket (Mini App /bookings/[id]): the promo it
  // used and how it was paid.
  coupon: { select: { redeemCode: true, name: true } },
  paymentMethod: { select: { code: true } },
  // Net credit spent on the booking, summed by the route.
  creditHistoryLogs: { select: { amount: true, action: true } },
  // A change still being paid for: blocks another change (the list's
  // `modifyBlock`), without a query per booking.
  modifications: { where: { status: "pending" as const }, select: { id: true } },
} satisfies Prisma.BookingInclude;

/** A customer sees their own bookings and nothing else — the id comes from the
 *  session, so there is no filter here a caller could widen. */
export function listCustomerBookings(customerId: bigint) {
  return prisma.booking.findMany({
    where: { customerId, AND: [ACTIVE_BOOKING_WHERE] },
    orderBy: { createdAt: "desc" },
    include: CUSTOMER_BOOKING_INCLUDE,
  });
}

/**
 * The money of every version of the listed bookings that were changed (Mini
 * App modify), by booking `no`: each version's credit ledger rows and the
 * methods of its confirmed booking payments. A change leaves the money on the
 * row it was paid on — A's payment stays on A, the difference lands on B —
 * so the ticket's "paid with" and credit spent read the whole chain. One
 * query for the whole list; failed attempts are left out. Bookings never
 * changed aren't looked up (their own row has it all).
 */
export async function listBookingChainMoney(
  customerId: bigint,
  bookings: { no: string | null; modifiedCount: number }[],
): Promise<Map<string, { ledger: { amount: unknown; action: string }[]; bankCodes: string[] }>> {
  const nos = uniq(compact(map(filter(bookings, (b) => b.modifiedCount > 0), (b) => b.no)));
  const out = new Map<string, { ledger: { amount: unknown; action: string }[]; bankCodes: string[] }>();
  if (nos.length === 0) return out;
  const rows = await prisma.booking.findMany({
    where: { customerId, no: { in: nos }, status: { not: "failed" } },
    select: {
      no: true,
      creditHistoryLogs: { select: { amount: true, action: true } },
      payments: {
        where: { purpose: "booking", status: "confirmed" },
        select: { paymentMethod: { select: { code: true } } },
      },
      // A multi-court payment sits on the group's first booking only; the
      // others reach it through payment_bookings.
      paymentBookings: {
        where: { payment: { purpose: "booking", status: "confirmed" } },
        select: { payment: { select: { paymentMethod: { select: { code: true } } } } },
      },
    },
  });
  for (const row of rows) {
    if (row.no === null) continue;
    const entry = out.get(row.no) ?? { ledger: [], bankCodes: [] };
    entry.ledger.push(...row.creditHistoryLogs);
    for (const p of [...row.payments, ...map(row.paymentBookings, (pb) => pb.payment)]) {
      if (!includes(entry.bankCodes, p.paymentMethod.code)) entry.bankCodes.push(p.paymentMethod.code);
    }
    out.set(row.no, entry);
  }
  return out;
}

export type CustomerBookingScope = "upcoming" | "past";

/**
 * My Bookings' tabs (2026-10-21), so a customer with 100+ bookings isn't sent
 * them all at once. Only paid bookings are listed — cancelled ones left both
 * tabs the same day, and expired, pending, unpaid and failed ones never
 * showed. Upcoming is one that hasn't started (or has no slots); Past is one
 * that has.
 *
 * Whether a booking has started is a venue-time question, so it is answered
 * the way the list route answers it (`bookingSlotStartsAt`) over a light scan
 * of ids and first slots, and only the requested page is read in full.
 * Upcoming is soonest session first; Past is most recently played first.
 */
export async function listCustomerBookingsInScope(
  customerId: bigint,
  scope: CustomerBookingScope,
  page?: { skip: number; take: number },
) {
  const rows = await prisma.booking.findMany({
    where: { customerId, status: "paid", AND: [ACTIVE_BOOKING_WHERE] },
    // id breaks ties: offset pages need one fixed order or a booking can
    // repeat or vanish.
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      bookingSlots: {
        orderBy: { hour: "asc" },
        take: 1,
        select: { slotDate: true, hour: true },
      },
    },
  });

  const now = Date.now();
  // Ordered by session (2026-11-17): Upcoming soonest first, Past most
  // recently played first. No slots = never "started", so it goes last in
  // Upcoming. The sort is stable, so ties keep newest-booked first.
  const ids = rows
    .map((row) => {
      const first = row.bookingSlots[0];
      const startsAt = first
        ? bookingSlotStartsAt(first.slotDate, first.hour).getTime()
        : Infinity;
      return { id: row.id, startsAt };
    })
    .filter(({ startsAt }) => (startsAt >= now) === (scope === "upcoming"))
    .sort((a, b) =>
      scope === "upcoming" ? a.startsAt - b.startsAt : b.startsAt - a.startsAt,
    )
    .map(({ id }) => id);

  const pageIds = page ? ids.slice(page.skip, page.skip + page.take) : ids;
  const rowsById = pageIds.length
    ? await prisma.booking.findMany({
        where: { id: { in: pageIds } },
        include: CUSTOMER_BOOKING_INCLUDE,
      })
    : [];
  // `in` doesn't keep the order asked for — put the page back in it.
  const bookings = pageIds.flatMap((id) => rowsById.filter((b) => b.id === id));

  return { bookings, total: ids.length };
}

/** Bookings are identified to staff and customers as GSC-00000001, GSC-00000002, …
 *  — one running series across every branch. The next number is read off the
 *  highest one issued so far rather than a counter table, so it stays correct
 *  through restores and manual inserts. */
export async function nextBookingNos(
  count: number,
  db: Pick<Prisma.TransactionClient, "$queryRaw"> = prisma,
) {
  // The highest plain number, compared as a number: the padding makes a string
  // sort agree with a numeric one only until the series outgrows it. Numbers
  // with a suffix (old modify chains, renamed when modify was removed) aren't
  // part of the series. The digits are cut with a pattern in the SQL, not a
  // position parameter: Prisma sends a JS number as bigint, and Postgres has
  // no substring(varchar, bigint).
  const [latest] = await db.$queryRaw<{ n: bigint | null }[]>`
    SELECT MAX(CAST(SUBSTRING(no FROM '[0-9]+$') AS BIGINT)) AS n
    FROM bookings
    WHERE no ~ ${`^${BOOKING_NO_PREFIX}-[0-9]+$`}
  `;
  const current = Number(latest?.n ?? 0);
  // A series past 99,999,999 keeps counting rather than wrapping — it just gets
  // one digit wider.
  return Array.from(
    { length: count },
    (_, i) =>
      `${BOOKING_NO_PREFIX}-${String(current + 1 + i).padStart(BOOKING_NO_DIGITS, "0")}`,
  );
}

const BOOKING_NO_PREFIX = "GSC";
const BOOKING_NO_DIGITS = 4;

/**
 * Reading the highest number and inserting it aren't atomic, so two bookings
 * created at once can pick the same one; the unique index on booking.no catches
 * that and this simply tries again with the number the winner didn't take.
 * Only a collision on `no` is retried — a slot clash has to surface to the
 * caller as the 409 it is.
 */
export async function withBookingNos<T>(
  count: number,
  create: (nos: string[]) => Promise<T>,
): Promise<T> {
  return retryOnBookingNoConflict(async () => create(await nextBookingNos(count)));
}

/** Runs `run` again when it lost the race for a booking number. `run` must be
 *  a whole transaction: Postgres aborts the one the collision happened in. */
export async function retryOnBookingNoConflict<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (attempt >= 4 || !isBookingNoConflict(e)) throw e;
    }
  }
}

/**
 * Gives these bookings their numbers, in id order (a checkout's court order).
 * One that already has a number keeps it. For a booking that has just become
 * real: its ABA payment landed, or staff reopened a failed one. Call it inside
 * a transaction run by `retryOnBookingNoConflict`.
 */
export async function assignBookingNosTx(
  tx: Prisma.TransactionClient,
  bookingIds: bigint[],
): Promise<void> {
  const missing = await tx.booking.findMany({
    where: { id: { in: bookingIds }, no: null },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  if (missing.length === 0) return;
  const nos = await nextBookingNos(missing.length, tx);
  for (const [i, { id }] of missing.entries()) {
    await tx.booking.update({ where: { id }, data: { no: nos[i] } });
  }
}

export function isBookingNoConflict(e: unknown) {
  if (!isUniqueConstraintError(e)) return false;
  const target = (e as { meta?: { target?: unknown } }).meta?.target;
  const fields = Array.isArray(target)
    ? target
    : typeof target === "string"
      ? [target]
      : [];
  return fields.some((f) => typeof f === "string" && f.includes("no"));
}

export function listBookings(filters: {
  branchId?: bigint;
  dateFrom?: Date;
  dateTo?: Date;
}) {
  return prisma.booking.findMany({
    where: {
      AND: [ACTIVE_BOOKING_WHERE],
      branchId: filters.branchId,
      bookingSlots: filters.dateFrom
        ? {
            some: {
              slotDate: {
                gte: filters.dateFrom,
                ...(filters.dateTo ? { lte: filters.dateTo } : {}),
              },
            },
          }
        : undefined,
    },
    orderBy: { createdAt: "desc" },
    include: {
      customer: true,
      court: { include: { branch: true } },
      trainer: true,
      bookingSlots: true,
    },
  });
}

export async function getBooking(id: bigint) {
  const booking = await prisma.booking.findUnique({
    where: { id },
    include: {
      customer: true,
      court: { include: { branch: true, courtType: true } },
      trainer: true,
      coupon: true,
      paymentMethod: true,
      bookingSlots: { orderBy: { hour: "asc" } },
      // Add-on lines (2026-11-18) — the detail dialog lists them and the
      // drawer pre-fills them on edit.
      bookingAddOns: { orderBy: { id: "asc" } },
      // payments.booking_id names only the first booking of a multi-court
      // checkout, so the payments come through payment_bookings.
      paymentBookings: {
        include: { payment: { include: { paymentMethod: true } } },
        orderBy: { createdAt: "desc" },
      },
      // Deploy window: a payment the old code wrote after the migration has no
      // payment_bookings row yet — shown with its whole amount as the share.
      payments: {
        where: { purpose: "booking", status: "confirmed", paymentBookings: { none: {} } },
        include: { paymentMethod: true },
      },
      // The credit ledger of this booking: a split's credit part is its
      // debits, and the booking's method names the rest.
      creditHistoryLogs: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!booking) return null;

  const actorIds = [
    ...new Set(
      filter(
        [booking.createdBy, booking.updatedBy],
        (v): v is bigint => v != null,
      ),
    ),
  ];
  const actors = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, name: true },
      })
    : [];
  const actorName = (id: bigint | null) =>
    id ? (find(actors, (a) => a.id === id)?.name ?? null) : null;

  // The booking's version history (a Mini App change keeps the replaced row),
  // oldest first. A booking that was never changed is a one-row chain.
  const chainIds = await bookingChainIdsTx(prisma as unknown as Prisma.TransactionClient, id);
  const chainRows = chainIds.length
    ? await prisma.booking.findMany({
        where: { id: { in: chainIds } },
        include: { court: true, bookingSlots: { orderBy: { hour: "asc" } } },
      })
    : [];
  const versions = filter(
    map(chainIds, (cid) => find(chainRows, (r) => r.id === cid)),
    (r): r is (typeof chainRows)[number] => r != null,
  ).map((r) => {
    // A replaced row has no slots left; its session is in previous_session.
    const slots = sessionSlots(r);
    return {
      id: r.id,
      no: r.no,
      status: r.status,
      courtCode: r.court.code,
      date: slots[0]?.slotDate.toISOString().slice(0, 10) ?? null,
      hours: map(slots, (s) => dateToHHMM(s.hour)),
      total: r.total,
      createdAt: r.createdAt,
      modifiedCount: r.modifiedCount,
    };
  });

  const { paymentBookings, payments: unallocated, ...rest } = booking;
  const payments = [
    ...map(paymentBookings, (pb) => ({
      id: pb.payment.id,
      paymentMethod: pb.payment.paymentMethod,
      amount: pb.payment.amount,
      allocateAmount: pb.allocateAmount,
      status: pb.payment.status,
      createdAt: pb.payment.createdAt,
    })),
    ...map(unallocated, (p) => ({
      id: p.id,
      paymentMethod: p.paymentMethod,
      amount: p.amount,
      allocateAmount: p.amount,
      status: p.status,
      createdAt: p.createdAt,
    })),
  ];

  return {
    ...rest,
    payments,
    versions,
    createdByName: actorName(booking.createdBy),
    updatedByName: actorName(booking.updatedBy),
  };
}

/** Every status is editable except `modified` — staff correct old bookings
 *  (wrong customer, wrong people count, a typo in the note) as a matter of
 *  course, and the board is where they find them. A `modified` row was replaced
 *  by a newer version and is read-only: editing it would reopen it and
 *  double-book its replacement (`updateBooking` refuses it too). Re-claiming a
 *  court someone else has taken since isn't a risk the status gate was needed
 *  for: `booking_slots`' unique (court_slot_id, slot_date) index rejects the
 *  collision, and `updateBooking` turns that into "That slot was just taken —
 *  pick another." Both the list and the detail dialog gate their Edit button on
 *  this constant. */
export const EDITABLE_BOOKING_STATUSES = filter(BOOKING_STATUSES, (s) => s !== "modified");

/** A `modified` row was replaced by a newer version of the same booking. */
const REPLACED_MESSAGE = "This booking was replaced by a change.";

/** Statuses that have given up their slot rows (see `cancelBooking`). Editing one
 *  necessarily re-creates them, so it can't stay in a status that means "holds no
 *  slots" — a cancelled booking sitting on slot rows is a ghost that blocks the hour
 *  while the board draws it as open. */
const SLOTLESS_BOOKING_STATUSES = ["cancelled", "expired", "failed", "modified"] as const;

/**
 * Staff edit of an existing booking: customer, court, date, hours, pricing and
 * people count are all changeable, and the slot rows plus totals are rebuilt from
 * scratch rather than patched. The old rows are dropped inside the same
 * transaction that writes the new ones, so re-saving a booking on its own hours
 * doesn't collide with itself, while `booking_slots_slot` still rejects an hour
 * another booking took in the meantime.
 *
 * Money already collected is deliberately left alone — payments and coupon
 * redemptions keep pointing at this booking, and any difference between what was
 * paid and the new total is settled by staff the same way an unpaid walk-in is.
 */
export async function updateBooking(
  id: bigint,
  input: UpdateBookingInput,
  updatedById: bigint,
) {
  const existing = await prisma.booking.findUnique({
    where: { id },
    include: { ...MODIFICATIONS_SELECT, bookingAddOns: true },
  });
  if (!existing) throw new BookingError("Booking not found.", 404);
  // Re-saving it would reopen it (it is slotless) and double-book its replacement.
  if (isReplaced(existing)) throw new BookingError(REPLACED_MESSAGE, 409);

  // Saving a cancelled/expired/failed booking hands it its slots back, so it reopens
  // as confirmed rather than staying in a status that claims it holds none. Staff can
  // cancel it again; the alternative is a row that silently occupies an hour.
  const reopened = includes(SLOTLESS_BOOKING_STATUSES, existing.status);

  const court = await prisma.court.findUnique({
    where: { id: BigInt(input.courtId) },
    include: { courtType: true },
  });
  // A deleted or unlisted court is gone from every picker; this stops a
  // request that names one directly.
  if (!court || court.deletedAt || !court.isActive)
    throw new BookingError("Court not found.", 404);
  if (court.status !== "active")
    throw new BookingError("This court is under maintenance.", 409);

  const priced = await priceBooking(input, court);
  const { rateTier, pricingMode, slots } = priced;

  // Add-ons (2026-11-18). Left out of the request = keep what the booking has.
  // Sent = the new list; lines the booking already has keep their booked
  // price/name/coupon flag/unit (even if the add-on was since edited or turned
  // off), new ones are priced from the branch's current list. Per-hour lines
  // follow the booking's new length either way.
  const bookingHours = bookingHoursOf(slots.length);
  const existingLines: AddOnLine[] = repriceAddOnLines(
    map(existing.bookingAddOns, (l) => ({
      addOnId: l.addOnId,
      name: l.name,
      price: Number(l.price),
      quantity: l.quantity,
      amount: Number(l.amount),
      couponApplicable: l.couponApplicable,
      priceUnit: l.priceUnit as AddOnLine["priceUnit"],
      hours: l.hours === null ? null : Number(l.hours),
    })),
    bookingHours,
  );
  let addOnLines = existingLines;
  if (input.addOns) {
    const booked = map(existingLines, (l) => ({
      id: l.addOnId,
      name: l.name,
      price: l.price,
      couponApplicable: l.couponApplicable,
      priceUnit: l.priceUnit,
    }));
    const offered = filter(
      await listBranchAddOns(court.branchId),
      (a) => !find(booked, (b) => b.id === a.id),
    );
    const built = buildAddOnLines(input.addOns, [...booked, ...offered], bookingHours);
    if (!built.ok) throw new BookingError(built.reason, 422);
    addOnLines = built.lines;
  }
  const { subTotal, couponBase } = bookingTotalsWithAddOns(priced.subTotal, addOnLines);

  const paymentMethodId = await paymentMethodIdForCode(input.paymentMethod);
  // The discount is whatever was already granted — this edit doesn't re-run coupon
  // rules, so a re-priced booking keeps its discount rather than losing it. A
  // discount larger than what the coupon may discount (court + coupon-applicable
  // add-ons) would otherwise make the total wrong or negative.
  const keptDiscount = Math.min(Number(existing.discountTotal), couponBase);

  // Staff manage a paid booking's promo code on edit (2026-10-03): add one,
  // replace it, or remove it — still one code per booking. Read outside the
  // transaction like at create — configuration, not contended state; only the
  // usage counts are judged under the coupon's lock below.
  const candidate = input.redeemCode
    ? await findCouponByCode(input.redeemCode)
    : null;
  if (input.redeemCode || input.clearCoupon) {
    if (existing.status !== "paid") {
      throw new BookingError("A promo code can only be changed on a paid booking here.", 422);
    }
    if (input.redeemCode && !candidate) {
      throw new BookingError("That code isn't valid.", 422);
    }
  }
  // Re-sending the code it already has changes nothing.
  const replacing = !!candidate && candidate.id !== existing.couponId;
  const dropOld = existing.couponId != null && (!!input.clearCoupon || replacing);

  try {
    return await retryOnBookingNoConflict(() => prisma.$transaction(async (tx) => {
      // Claim the row before anything is written: the pre-read above can be
      // stale if a Mini App change replaced this booking meanwhile, and an edit
      // would then reopen it and double-book. The conditional write also takes
      // the row lock, so a change committing later waits for this edit.
      const claim = await tx.booking.updateMany({
        where: { id, NOT: REPLACED_BOOKING_WHERE },
        data: { updatedBy: updatedById },
      });
      if (claim.count === 0) throw new BookingError(REPLACED_MESSAGE, 409);

      const customer = await tx.customer.findUniqueOrThrow({
        where: { id: BigInt(input.customerId) },
      });

      // Same rules as New Booking, judged under the coupon's row lock. The
      // discount lowers the total: a smaller "Pay more", or money owed back —
      // which, like any cheaper edit, the drawer shows and Save doesn't move.
      // The old code's use is deactivated first: that hands it back (only
      // active uses count), so its limits don't count this booking against
      // the code that replaces it — or against itself, re-applied later.
      let couponId = dropOld ? null : existing.couponId;
      let discountTotal = dropOld ? 0 : keptDiscount;
      if (dropOld) {
        await tx.couponRedemption.updateMany({
          where: { bookingId: id, isActive: true },
          data: { isActive: false },
        });
      }
      if (replacing) {
        const uses = await lockAndCountCouponUses(tx, candidate.id, customer.id);
        const applied = applyCoupon(candidate, {
          branchId: court.branchId,
          subTotal: couponBase,
          ...uses,
        });
        if (!applied.ok) throw new BookingError(applied.reason, 422);
        couponId = applied.couponId;
        discountTotal = applied.discount;
      }

      const total = roundToCents(subTotal - discountTotal);
      // The court / add-ons split of the same money (2026-11-26).
      const price = bookingPriceBreakdown(priced.subTotal, addOnLines, discountTotal);
      const creditExtra = input.payExtraWithCredit
        ? await payEditExtraWithCredit(tx, {
            id,
            existing,
            customer,
            newTotal: total,
            paymentMethodId,
          })
        : 0;

      await tx.bookingSlot.deleteMany({ where: { bookingId: id } });
      await tx.bookingAddOn.deleteMany({ where: { bookingId: id } });

      // Re-pricing can clamp the discount (a smaller booking than the coupon is
      // worth), so the redemption has to move with it or the coupon-usage
      // report totals stop matching the bookings they came from. It moves by
      // the change in THIS booking's discount, not to it: a multi-court
      // checkout's redemption sits on its first booking and holds the whole
      // checkout's discount (2026-12-04). For one court the two are the same.
      // A reopened booking's redemption goes active again for the same reason
      // cancelling deactivated it.
      if (!dropOld) {
        await tx.couponRedemption.updateMany({
          where: { bookingId: id },
          data: {
            discountAmount: {
              increment: roundToCents(discountTotal - Number(existing.discountTotal)),
            },
            ...(reopened ? { isActive: true } : {}),
          },
        });
      }
      if (replacing && couponId != null) {
        await tx.couponRedemption.create({
          data: {
            couponId,
            bookingId: id,
            customerId: customer.id,
            discountAmount: discountTotal,
            isActive: true,
          },
        });
      }

      // A failed booking never got a number; reopened as paid, it needs one.
      if (reopened && existing.no === null) await assignBookingNosTx(tx, [id]);

      return tx.booking.update({
        where: { id },
        data: {
          branchId: court.branchId,
          customerId: customer.id,
          courtId: court.id,
          // Correcting a mis-tapped method is the point of having this on the
          // edit form, so clearing it back to "not recorded" has to be possible
          // too — this is a replacement, not a merge, exactly like every other
          // field this update rebuilds from the submitted form.
          // An extra paid with credit sets the method itself (see
          // payEditExtraWithCredit).
          paymentMethodId: creditExtra > 0 ? undefined : paymentMethodId,
          // Cleared alongside the method it belongs to: switching a booking
          // from KHQR back to Cash must not leave the old KHQR reference
          // attached to it. Same replace-not-merge rule as every other field
          // this update rebuilds from the submitted form.
          paymentReference: input.paymentReference || null,
          pricingMode,
          rateTier,
          peopleCount: input.peopleCount,
          billedPeople: pricingMode === "per_person" ? input.peopleCount : 1,
          subTotal,
          couponId,
          discountTotal,
          total,
          bookingAmount: price.bookingAmount,
          addOnsAmount: price.addOnsAmount,
          bookingDiscount: price.bookingDiscount,
          addOnsDiscount: price.addOnsDiscount,
          bookingTotal: price.bookingTotal,
          addOnsTotal: price.addOnsTotal,
          internalNote: input.internalNote || null,
          // Staff can switch walk-in ↔ phone call; a Mini App booking stays
          // mini_app, and leaving it out keeps what the booking had.
          source: existing.source === "mini_app" ? undefined : (input.source ?? undefined),
          ...(reopened ? { status: "paid" as const } : {}),
          updatedBy: updatedById,
          bookingSlots: { create: slots },
          bookingAddOns: { create: addOnRows(addOnLines) },
        },
        include: {
          bookingSlots: true,
          customer: true,
          court: { include: { branch: true } },
        },
      });
    }, BOOKING_TRANSACTION_OPTIONS));
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      throw new BookingError("That slot was just taken — pick another.", 409);
    }
    // The balance was spent elsewhere between the drawer's check and the
    // debit's guarded update — matched by type, as at create.
    if (e instanceof InsufficientCreditError) {
      throw new BookingError("Insufficient credit balance.", 402);
    }
    throw e;
  }
}

/**
 * An edit that made a paid booking pricier, paid from the customer's credit
 * (2026-10-03). The extra is the server's own number — the new total less the
 * total already paid — never one from the drawer, and credit pays all of it
 * or none (the all-or-nothing rule of 2026-10-02).
 *
 * The claim on the booking's current total runs first, so two staff saving
 * the same booking can't both charge for one price change. Then the debit
 * (tied to the booking, so a refunding cancel counts it). The booking keeps
 * the method of what was already paid — the extra is its ledger debit, so a
 * cash booking becomes a cash + credit split — or becomes credits when it had
 * none recorded.
 */
async function payEditExtraWithCredit(
  tx: Prisma.TransactionClient,
  {
    id,
    existing,
    customer,
    newTotal,
    paymentMethodId,
  }: {
    id: bigint;
    existing: { status: string; total: Prisma.Decimal | number | string; paymentMethodId: bigint | null };
    customer: { id: bigint; uuid: string };
    newTotal: number;
    paymentMethodId: bigint | null;
  },
): Promise<number> {
  if (existing.status !== "paid") {
    throw new BookingError("Only a paid booking can pay a price change with credit.", 422);
  }
  if (customer.uuid === WALKIN_CUSTOMER_UUID) {
    throw new BookingError("Pick a real customer to pay with credit.", 422);
  }
  const paidTotal = roundToCents(Number(existing.total));
  const extra = roundToCents(newTotal - paidTotal);
  if (extra <= 0) {
    throw new BookingError("This change has no extra to pay.", 422);
  }

  const claimed = await tx.booking.updateMany({
    where: { id, status: "paid", total: paidTotal },
    data: { total: paidTotal },
  });
  if (claimed.count === 0) {
    throw new BookingError("This booking was just changed — reopen it and try again.", 409);
  }

  await debitCustomerCreditTx(tx, customer.id, extra, {
    action: "Booking change payment",
    bookingId: id,
  });

  const paidWith =
    paymentMethodId ??
    existing.paymentMethodId ??
    (await tx.paymentMethod.findUniqueOrThrow({ where: { code: WALKIN_CREDIT_METHOD_CODE } })).id;
  await tx.booking.update({ where: { id }, data: { paymentMethodId: paidWith } });
  return extra;
}

/**
 * The walk-in drawer's edit body: the booking's details, plus — on a paid
 * booking whose edit made it pricier — whether the customer pays that extra
 * from their credit (2026-10-03). Edit-only, so it never reaches the create
 * or customer schemas.
 */
export const updateBookingInputSchema = walkInBookingInputSchema.extend({
  payExtraWithCredit: z.boolean().optional(),
  // Staff removing a paid booking's promo code. With `redeemCode` too, the
  // code is replaced rather than removed.
  clearCoupon: z.boolean().optional(),
});
export type UpdateBookingInput = z.infer<typeof updateBookingInputSchema>;

/** Mark as Paid: how the customer paid for a staff unpaid booking — and,
 *  optionally, a promo code and/or credit applied at that moment
 *  (2026-09-25). The counter method is required only if something is still
 *  due after promo and credit. */
export const confirmPendingInputSchema = z.object({
  status: z.literal("paid"),
  paymentMethod: z.enum(WALKIN_PAYMENT_METHOD_CODES).optional().nullable(),
  paymentReference: z.string().trim().max(255).optional().nullable(),
  redeemCode: z.string().trim().toUpperCase().max(255).optional().nullable(),
  useCredit: z.boolean().optional(),
  creditAmount: z.number().optional().nullable(),
});
export type ConfirmPendingInput = z.infer<typeof confirmPendingInputSchema>;

/**
 * Mark as Paid (2026-09-25): confirms a staff "Pay later" booking once the
 * customer pays at the desk — before, during or after the session.
 *
 * A conditional claim on `unpaid`, so two staff
 * (or Mark as Paid racing a Cancel) can't both win, and a Mini App booking
 * waiting for ABA can never be confirmed by hand. The claim runs FIRST and
 * everything that decides money is read after it, under its row lock — so an
 * edit committed just before (a price change) is what gets charged.
 *
 * Then, in order: an optional promo code (same rules as New Booking,
 * re-judged under the coupon's lock; a booking keeps at most one code), the
 * amount still due (total less credit already spent), optional credit (same
 * all-or-nothing rule as New Booking: `counterCreditSpend` against the
 * balance read here),
 * and the counter method for whatever is left — required only if something
 * is. Any refusal throws after the claim, rolling the whole thing back.
 *
 * Records: the booking's method is the counter method whenever something
 * was left for it, credits when credit paid it all. The credit part is the
 * booking's ledger debits.
 */
export async function confirmPendingBooking(
  id: bigint,
  input: ConfirmPendingInput,
  updatedById: bigint | null,
) {
  const candidate = input.redeemCode ? await findCouponByCode(input.redeemCode) : null;
  if (input.redeemCode && !candidate) throw new BookingError("That code isn't valid.", 422);

  const method = input.paymentMethod
    ? await prisma.paymentMethod.findUnique({ where: { code: input.paymentMethod } })
    : null;
  if (input.paymentMethod && !method) {
    throw new BookingError(`Payment method "${input.paymentMethod}" isn't configured.`, 422);
  }

  try {
    return await prisma.$transaction(async (tx) => {
      // Only to answer 404 vs 409 clearly; what to charge is read after the claim.
      const booking = await tx.booking.findUnique({
        where: { id },
        select: { status: true, ...MODIFICATIONS_SELECT },
      });
      if (!booking) throw new BookingError("Booking not found.", 404);
      if (isReplaced(booking)) throw new BookingError(REPLACED_MESSAGE, 409);
      if (!isUnpaidBooking(booking)) {
        throw new BookingError("This booking is no longer unpaid.", 409);
      }

      const claimed = await tx.booking.updateMany({
        where: { id, status: "unpaid" },
        data: {
          status: "paid",
          ...(input.paymentReference !== undefined
            ? { paymentReference: input.paymentReference || null }
            : {}),
          updatedBy: updatedById,
        },
      });
      if (claimed.count === 0) {
        throw new BookingError("This booking is no longer unpaid.", 409);
      }

      const current = await tx.booking.findUniqueOrThrow({
        where: { id },
        select: {
          branchId: true,
          subTotal: true,
          total: true,
          couponId: true,
          customerId: true,
          customer: { select: { uuid: true, creditBalance: true } },
          creditHistoryLogs: { where: { amount: { lt: 0 } }, select: { amount: true } },
          bookingAddOns: { select: { amount: true, couponApplicable: true } },
        },
      });

      // 1. Promo — one code per booking.
      let total = roundToCents(Number(current.total));
      if (candidate) {
        if (current.couponId != null) {
          throw new BookingError("This booking already has a promo code.", 422);
        }
        const uses = await lockAndCountCouponUses(tx, candidate.id, current.customerId);
        const addOnLines = map(current.bookingAddOns, (l) => ({
          amount: Number(l.amount),
          couponApplicable: l.couponApplicable,
        }));
        const applied = applyCoupon(candidate, {
          branchId: current.branchId,
          // Court + coupon-applicable add-ons only (2026-11-18).
          subTotal: couponBaseOfBooking(Number(current.subTotal), addOnLines),
          ...uses,
        });
        if (!applied.ok) throw new BookingError(applied.reason, 422);
        total = roundToCents(Number(current.subTotal) - applied.discount);
        // The discount is new, so its court / add-ons split is too (2026-11-26).
        // The court amount is the subtotal less every add-on line.
        const price = bookingPriceBreakdown(
          roundToCents(Number(current.subTotal) - sumBy(addOnLines, "amount")),
          addOnLines,
          applied.discount,
        );
        await tx.booking.update({
          where: { id },
          data: {
            couponId: applied.couponId,
            discountTotal: applied.discount,
            total,
            bookingAmount: price.bookingAmount,
            addOnsAmount: price.addOnsAmount,
            bookingDiscount: price.bookingDiscount,
            addOnsDiscount: price.addOnsDiscount,
            bookingTotal: price.bookingTotal,
            addOnsTotal: price.addOnsTotal,
          },
        });
        await tx.couponRedemption.create({
          data: {
            couponId: applied.couponId,
            bookingId: id,
            customerId: current.customerId,
            discountAmount: applied.discount,
            isActive: true,
          },
        });
      }

      // 2. What is still due after credit already spent at creation.
      const creditBefore = roundToCents(
        -current.creditHistoryLogs.reduce((sum, l) => sum + Number(l.amount), 0),
      );
      // A promo may not bring the total under credit already paid — that would
      // leave the customer overpaid with nothing recording it (review finding).
      if (candidate && total < creditBefore) {
        throw new BookingError(
          "This promo would bring the total below the credit already paid.",
          422,
        );
      }
      const due = roundToCents(Math.max(total - creditBefore, 0));

      // 3. Credit now.
      let creditNow = 0;
      if (input.useCredit) {
        if (current.customer.uuid === WALKIN_CUSTOMER_UUID) {
          throw new BookingError("Pick a real customer to pay with credit.", 422);
        }
        creditNow = counterCreditSpend(
          due,
          Number(current.customer.creditBalance),
          input.creditAmount,
        ).creditApplied;
        if (creditNow <= 0) {
          throw new BookingError("This customer has no credit balance to pay with.", 422);
        }
        await debitCustomerCreditTx(tx, current.customerId, creditNow, {
          action: "Booking payment",
          bookingId: id,
        });
      }

      // 4. The counter method, for whatever is left.
      const rest = roundToCents(Math.max(due - creditNow, 0));
      if (rest > 0 && !method) {
        throw new BookingError("Choose how the rest was paid.", 422);
      }

      // 5. Records.
      const anyCredit = creditBefore + creditNow > 0;
      if (rest > 0 || (!anyCredit && method)) {
        await tx.booking.update({ where: { id }, data: { paymentMethodId: method!.id } });
      } else if (anyCredit) {
        const credits = await tx.paymentMethod.findUniqueOrThrow({
          where: { code: WALKIN_CREDIT_METHOD_CODE },
        });
        await tx.booking.update({ where: { id }, data: { paymentMethodId: credits.id } });
      }

      return tx.booking.findUniqueOrThrow({ where: { id } });
    }, BOOKING_TRANSACTION_OPTIONS);
  } catch (e) {
    // The balance can be spent elsewhere between the read above and the
    // debit's guarded update — a 402 like New Booking, not a crash (review
    // finding). Matched by type, never by message.
    if (e instanceof InsufficientCreditError) {
      throw new BookingError("Insufficient credit balance.", 402);
    }
    throw e;
  }
}

/**
 * Cancels a booking: frees its court hours, hands back its coupon use, and —
 * only when the caller asks — refunds what was paid as credit.
 *
 * The refund is opt-in because the two surfaces have opposite defaults.
 * Staff/admin cancellation is an override and per ARCHITECTURE.md is
 * deliberately *not* auto-refunded ("cancels with no automatic refund... a
 * manual credit adjustment via the ledger is available if the client wants to
 * make an exception") — it also runs mostly against the walk-in placeholder
 * customer, whose always-zero-balance invariant an automatic refund would
 * break. Customer self-service cancellation inside the ≥2h window always
 * refunds; it passes `refundCreditToCustomer`. Since 2026-10-06 staff choose
 * per cancel — "Cancel, no refund" or "Cancel and refund" — and the latter
 * passes it too; the walk-in placeholder is refused (see below).
 *
 * T12: idempotency — a refund must never be issued twice for one booking. The
 * confirmed→cancelled transition below is that guard: it is a conditional
 * update, so a retried or racing second cancel matches no row, throws, and
 * never reaches the refund.
 */
export async function cancelBooking(
  id: bigint,
  updatedById: bigint | null,
  options?: {
    refundCreditToCustomer?: boolean;
    /** Staff only (2026-09-25): also cancel an `unpaid` ("Pay later")
     *  booking — see isUnpaidBooking. Opt-in so the Mini App's
     *  self-service cancel can't cancel a phone booking staff made for the
     *  customer. A Mini App booking waiting for ABA never matches. */
    allowStaffPending?: boolean;
    /** Why the customer cancelled (Mini App): the picked option and their
     *  note — `cancel_reason` / `cancel_note`. Left untouched when not given. */
    cancel?: { reason: string; note: string | null };
  },
) {
  return prisma.$transaction(async (tx) => {
    const current = await tx.booking.findUnique({
      where: { id },
      select: { status: true, ...MODIFICATIONS_SELECT },
    });
    if (current && isReplaced(current)) throw new BookingError(REPLACED_MESSAGE, 409);

    const result = await tx.booking.updateMany({
      where: options?.allowStaffPending
        ? {
            id,
            status: { in: ["paid", "unpaid"] },
          }
        : { id, status: "paid" },
      data: {
        status: "cancelled",
        updatedBy: updatedById,
        ...(options?.cancel
          ? {
              cancelReason: options.cancel.reason,
              cancelNote: options.cancel.note,
            }
          : {}),
      },
    });
    if (result.count === 0) {
      throw new BookingError(
        options?.allowStaffPending
          ? "Only a confirmed or pay-later booking can be cancelled this way."
          : "Only a confirmed booking can be cancelled this way.",
        409,
      );
    }

    // Free the slot: booking_slots' unique (court_slot_id, slot_date) index is
    // the only double-booking guarantee in this schema, so a cancelled
    // booking must give up its rows or the slot stays blocked forever.
    await tx.bookingSlot.deleteMany({ where: { bookingId: id } });

    // Hand the coupon use back the same way the court hour is handed back: only
    // active redemptions count toward `maxUse`/`usePerUser`, so deactivating
    // this one lets the customer spend the code on another booking. The row is
    // kept rather than deleted so the coupon-usage report can still show the
    // redemption happened.
    await tx.couponRedemption.updateMany({
      where: { bookingId: id },
      data: { isActive: false },
    });

    const booking = await tx.booking.findUniqueOrThrow({
      where: { id },
      include: {
        customer: true,
        court: { include: { branch: true } },
        bookingSlots: true,
      },
    });

    if (!options?.refundCreditToCustomer) {
      return { booking, refunded: 0, creditBalance: Number(booking.customer.creditBalance) };
    }

    // The walk-in placeholder's balance must stay zero, so a staff "Cancel
    // and refund" against it is refused (the throw rolls the cancel back too).
    if (booking.customer.uuid === WALKIN_CUSTOMER_UUID) {
      throw new BookingError("A walk-in guest has no credit account to refund to.", 409);
    }

    const refunded = await cancelRefundAmountTx(tx, id, Number(booking.total));

    if (refunded === 0) {
      return { booking, refunded: 0, creditBalance: Number(booking.customer.creditBalance) };
    }

    // Named for the cancel (2026-10-02), so the customer's credit history
    // says why the money came back — and who cancelled (2026-10-06), since
    // the ledger has no column of its own for that: the staff member by name
    // (copied at the time, so a later rename doesn't rewrite history), or
    // the customer — no staff user means the Mini App self-cancel
    // (`cancelCustomerBooking`), the only caller without one.
    const staff = updatedById
      ? await tx.user.findUnique({ where: { id: updatedById }, select: { name: true } })
      : null;
    const entry = await refundCustomerCreditTx(tx, booking.customerId, refunded, {
      action: staff
        ? `Cancel booking refund by ${staff.name}`
        : "Cancel booking refund by Customer (Mini App)",
      bookingId: id,
    });

    return { booking, refunded, creditBalance: Number(entry.balanceAfter) };
  });
}

/**
 * What cancelling this booking would refund as credit, read inside `tx`.
 *
 * What this booking actually paid comes from two sources, and a split
 * booking routinely carries BOTH: the credit half debits the ledger
 * (`debitCustomerCreditTx` — alongside the booking insert for a
 * credits-only booking, or at settlement for a split one), while the bank
 * half writes no ledger row at all (by design — ARCHITECTURE.md line 102)
 * and is proven by a `confirmed` `Payment` row instead. Both are looked
 * up and handed to `refundAmountForCancellation`, which SUMS them and
 * caps at the booking total. Summing is not defensive bookkeeping against
 * a freak double-payment — it is how a split booking gets refunded in
 * full. Reading only one source would refund half of every split.
 * Every debit, not just the first: a booking can be paid with credit
 * twice — when made (credit + pay later) and again at Mark as Paid. And
 * every credit back too (the ledger is netted): a cheaper change's
 * difference, or the refund of an earlier cancel when staff reopened the
 * booking — so a later cancel refunds only what is still paid.
 *
 * Shared by the cancel itself and the admin cancel dialog's preview, so the
 * figure staff are shown is the figure the ledger gets.
 */
async function cancelRefundAmountTx(
  tx: Prisma.TransactionClient,
  id: bigint,
  total: number,
): Promise<number> {
  // A modified booking's money sits on several rows of one chain (same `no`):
  // the old row's payment / debit, the new row's difference payment, debit or
  // difference-refund credit. Read the whole chain.
  const chainIds = await bookingChainIdsTx(tx, id);
  const ids = chainIds.length > 0 ? chainIds : [id];
  const ledger = await tx.creditHistoryLog.findMany({
    where: { bookingId: { in: ids } },
  });
  // Signed net of the chain's ledger (debits negative): what credit paid,
  // less what already went back as credit — a cheaper change's difference,
  // or an earlier cancel's refund of a booking staff since reopened.
  const ledgerNet =
    ledger.length > 0 ? roundToCents(ledger.reduce((sum, d) => sum + Number(d.amount), 0)) : null;
  // Gross credit debits: what credit actually paid, before anything came back.
  const creditDebited = roundToCents(
    ledger.reduce((sum, d) => sum + (Number(d.amount) < 0 ? -Number(d.amount) : 0), 0),
  );
  // Each booking's own share of its confirmed booking payments
  // (payment_bookings, 2026-12-04): one KHQR payment can pay for several
  // bookings (multi-court), and cancelling one refunds only its part. A
  // one-court payment's single row holds the whole amount.
  const paidShares = await tx.paymentBooking.findMany({
    where: { bookingId: { in: ids }, payment: { purpose: "booking", status: "confirmed" } },
    select: { allocateAmount: true },
  });
  // Deploy window: a payment the old code wrote after the migration has no
  // payment_bookings row yet — it paid its one booking in full.
  const unallocated = await tx.payment.findMany({
    where: {
      bookingId: { in: ids },
      purpose: "booking",
      status: "confirmed",
      paymentBookings: { none: {} },
    },
    select: { amount: true },
  });

  const abaPaid =
    paidShares.reduce((sum, p) => sum + Number(p.allocateAmount), 0) +
    unallocated.reduce((sum, p) => sum + Number(p.amount), 0);

  // Staff counter payments (2026-10-06): cash or KHQR taken at the desk
  // writes no Payment or ledger row — the booking's method is the record.
  // The booking's method is the counter one (a split's credit part is in
  // the ledger), so the counter took whatever credit and ABA didn't cover —
  // judged on the gross debits, so a refund already in the ledger doesn't
  // read as money the counter took. Mini App bookings never take counter
  // money (their `khqr` method means ABA, counted above).
  const counterPaid = await counterPaidTx(tx, id, total, {
    creditPaid: creditDebited,
    abaPaid,
  });
  const bankPaid = roundToCents(abaPaid + counterPaid);

  // Refund = min(total, max(bank + counter − ledgerNet, 0)).
  return refundAmountForCancellation(total, ledgerNet, bankPaid > 0 ? bankPaid : null);
}

/** What a staff booking took at the counter (cash / KHQR) — see above. */
async function counterPaidTx(
  tx: Prisma.TransactionClient,
  id: bigint,
  total: number,
  other: { creditPaid: number; abaPaid: number },
): Promise<number> {
  const booking = await tx.booking.findUnique({
    where: { id },
    select: { source: true, paymentMethod: { select: { code: true } } },
  });
  if (!booking || booking.source === "mini_app") return 0;

  if (!includes(WALKIN_PAYMENT_METHOD_CODES, booking.paymentMethod?.code)) return 0;
  return Math.max(roundToCents(total - other.creditPaid - other.abaPaid), 0);
}

/** Why "Cancel and refund" can't be picked for a booking, or null when it can. */
export type CancelRefundBlock = "walk_in" | "nothing_paid";

/**
 * What the admin cancel dialog shows before staff confirm: who the customer
 * is, their credit now, and what "Cancel and refund" would add. Read-only —
 * the cancel recomputes the amount inside its own transaction.
 */
export async function getCancelRefundPreview(id: bigint) {
  return prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findUnique({
      where: { id },
      include: { customer: true },
    });
    if (!booking) throw new BookingError("Booking not found.", 404);

    const creditBalance = Number(booking.customer.creditBalance);
    const isWalkIn = booking.customer.uuid === WALKIN_CUSTOMER_UUID;
    const refundAmount = isWalkIn
      ? 0
      : await cancelRefundAmountTx(tx, id, Number(booking.total));
    const blockedReason: CancelRefundBlock | null = isWalkIn
      ? "walk_in"
      : refundAmount === 0
        ? "nothing_paid"
        : null;

    return {
      customerName: booking.customer.name,
      creditBalance,
      refundAmount,
      creditAfter: creditBalance + refundAmount,
      blockedReason,
    };
  });
}

/** How long before the first booked hour a customer may still cancel themselves. */
export const CUSTOMER_CANCELLATION_WINDOW_HOURS = 2;

/**
 * Customer self-service cancellation from the Mini App. Ownership is checked
 * against the session's customer id — a booking that isn't theirs reads as
 * "not found" rather than confirming it exists — and the >=2h window is
 * enforced here, which is the one rule staff cancellation deliberately has no
 * equivalent of (staff override any deadline).
 *
 * This is the refunding half of the cancellation policy: a booking cancelled
 * in time hands its court hours back *and* returns what was paid as credit,
 * in one transaction. How much, and whether anything is owed at all, is
 * `refundAmountForCancellation` — a booking the customer never paid for from
 * credit frees the court and moves no money.
 */
export async function cancelCustomerBooking(
  id: bigint,
  customerId: bigint,
  /** Why they cancelled — see lib/cancel-reasons.ts. */
  cancel: { reason: string; note: string | null },
) {
  const booking = await prisma.booking.findFirst({
    where: { id, customerId },
    include: {
      bookingSlots: { orderBy: [{ slotDate: "asc" }, { hour: "asc" }] },
    },
  });
  if (!booking) throw new BookingError("Booking not found.", 404);

  const first = booking.bookingSlots[0];
  if (first) {
    const startsAt = bookingSlotStartsAt(first.slotDate, first.hour);
    const hoursAway = (startsAt.getTime() - Date.now()) / 3_600_000;
    if (hoursAway < CUSTOMER_CANCELLATION_WINDOW_HOURS) {
      throw new BookingError(
        `Bookings can only be cancelled at least ${CUSTOMER_CANCELLATION_WINDOW_HOURS} hours before they start. Call the front desk.`,
        409,
      );
    }
  }

  const result = await cancelBooking(id, null, {
    refundCreditToCustomer: true,
    cancel,
  });
  // The branch group hears about it (2026-10-23). The hours are the ones
  // read above: the cancel has just deleted the booking's slot rows.
  await notifyBookingCancelled(id, {
    slots: booking.bookingSlots,
    refunded: result.refunded,
  });
  return result;
}

/** `slotDate` is a date column and `hour` a time column; a booking's real start
 *  is the two put back together. Both hold venue-local wall clock, so the pair
 *  becomes a real instant through `venueWallClockToInstant` — the returned Date
 *  is comparable against `Date.now()`. */
export function bookingSlotStartsAt(slotDate: Date, hour: Date): Date {
  return venueWallClockToInstant(
    slotDate.toISOString().slice(0, 10),
    dateToHHMM(hour),
  );
}

export function isUniqueConstraintError(e: unknown) {
  return (
    typeof e === "object" &&
    e !== null &&
    "code" in e &&
    (e as { code?: string }).code === "P2002"
  );
}
