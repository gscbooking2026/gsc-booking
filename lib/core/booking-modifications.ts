import { z } from "zod";
import { isEqual, map, minBy, sortBy, uniq } from "lodash-es";
import type { BookingModification, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  BOOKING_TRANSACTION_OPTIONS,
  BookingError,
  CARRIED_METHOD_CODE,
  CUSTOMER_CANCELLATION_WINDOW_HOURS,
  MODIFIED_CANCEL_REASON,
  WALKIN_CREDIT_METHOD_CODE,
  bookingSlotStartsAt,
  priceBooking,
} from "@/lib/core/bookings";
import {
  InsufficientCreditError,
  debitCustomerCreditTx,
  refundCustomerCreditTx,
} from "@/lib/core/customers";
import { roundToCents } from "@/lib/core/money";
import {
  DONE_MODIFICATION_STATUSES,
  doneModificationStatus,
} from "@/lib/core/modification-status";
import { createModificationPayment } from "@/lib/core/payments";
import { dateToHHMM, hhmmToDate, hhmmToMinutes } from "@/lib/time";

/**
 * Customer booking modifications (Mini App, 2026-09-26): a customer changes a
 * confirmed booking they made in the Mini App — date/time, duration or court —
 * up to 2 hours before it starts, at most twice. Cheaper → refunded to credit;
 * pricier → credit first, the rest by ABA KHQR, applied once paid.
 * Spec: docs/superpowers/specs/2026-09-26-customer-booking-modification-design.md
 * Applying a change cancels the booking and creates a replacement with the same
 * number (2026-10-16, docs/superpowers/specs/2026-10-16-modify-as-new-booking-design.md).
 */

export const MAX_BOOKING_MODIFICATIONS = 2;

export const modifyBookingInputSchema = z.object({
  courtId: z.string().min(1, "Court is required"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
  // :00/:30 only, as for a new booking — any other mark would slip past the
  // exact-match slot checks and the unique slot index.
  hours: z
    .array(z.string().regex(/^([01]\d|2[0-3]):(00|30)$/, "Sessions start on the hour or half hour"))
    .min(1, "Pick a time"),
  paymentOption: z.enum(["abapay_khqr", "abapay_khqr_deeplink"]).optional(),
  // How the customer pays a pricier change (2026-10-16), as on a new booking:
  // Credit only if it covers the whole amount, else KHQR. Ignored when the
  // change costs the same or less.
  payWith: z.enum(["credits", "khqr"]).optional(),
});
export type ModifyBookingInput = z.infer<typeof modifyBookingInputSchema>;

type EligibilityBooking = {
  status: string;
  createdBy: unknown;
  modificationCount: number;
  bookingSlots: { slotDate: Date; hour: Date }[];
};

/**
 * Whether the customer may change this booking now, with the reason shown
 * when not. Pure — the routes and the settlement both re-run it.
 */
export function modificationEligibility(
  booking: EligibilityBooking,
  now: Date,
): { ok: true; modificationsLeft: number } | { ok: false; reason: string } {
  if (booking.createdBy != null) {
    return { ok: false, reason: "This booking was made at the front desk. Call them to change it." };
  }
  if (booking.status !== "paid") {
    return { ok: false, reason: "Only a confirmed booking can be changed." };
  }
  if (booking.modificationCount >= MAX_BOOKING_MODIFICATIONS) {
    return { ok: false, reason: "This booking has already been changed twice." };
  }
  const first = minBy(booking.bookingSlots, (s) =>
    bookingSlotStartsAt(s.slotDate, s.hour).getTime(),
  );
  if (!first) return { ok: false, reason: "This booking has no session to change." };
  const hoursAway =
    (bookingSlotStartsAt(first.slotDate, first.hour).getTime() - now.getTime()) / 3_600_000;
  if (hoursAway < CUSTOMER_CANCELLATION_WINDOW_HOURS) {
    return { ok: false, reason: "Changes close 2 hours before the start. Call the front desk." };
  }
  return { ok: true, modificationsLeft: MAX_BOOKING_MODIFICATIONS - booking.modificationCount };
}

/** Whether sorted half-hour marks form one unbroken session. */
function isContinuous(hours: string[]): boolean {
  for (let i = 1; i < hours.length; i++) {
    if (hhmmToMinutes(hours[i]) - hhmmToMinutes(hours[i - 1]) !== 30) return false;
  }
  return true;
}

/**
 * Everything a modification request is judged on, run identically by the
 * quote and the confirm: ownership, eligibility, no change already waiting on
 * a payment, a valid new session (same court type and branch, active court,
 * continuous, not in the past, actually different, free), and its price.
 */
export async function prepareModification(
  bookingId: bigint,
  customerId: bigint,
  input: Pick<ModifyBookingInput, "courtId" | "date" | "hours" | "payWith">,
  now: Date,
) {
  const booking = await prisma.booking.findFirst({
    where: { id: bookingId, customerId },
    include: { court: true, bookingSlots: true, coupon: true },
  });
  if (!booking) throw new BookingError("Booking not found.", 404);

  const eligibility = modificationEligibility(booking, now);
  if (!eligibility.ok) throw new BookingError(eligibility.reason, 409);

  // Only a request whose payment is still open blocks another: an abandoned
  // one (payment expired) mustn't lock the booking for good. A late
  // settlement of such a request is refused at apply time instead.
  const waiting = await prisma.bookingModification.findFirst({
    where: {
      bookingId,
      status: "pending",
      payment: { status: "pending", expiresAt: { gt: now } },
    },
  });
  if (waiting) {
    throw new BookingError("A change to this booking is still waiting for payment.", 409);
  }

  const hours = sortBy(uniq(input.hours));
  if (!isContinuous(hours)) {
    throw new BookingError("Pick one continuous session.", 422);
  }

  const court = await prisma.court.findUnique({ where: { id: BigInt(input.courtId) } });
  if (!court) throw new BookingError("Court not found.", 404);
  // Same court type (prices are set per court type) and same branch — a
  // booking can't be moved to another branch (user, 2026-09-30).
  if (court.courtTypeId !== booking.court.courtTypeId) {
    throw new BookingError("Pick a court of the same type.", 422);
  }
  if (court.branchId !== booking.court.branchId) {
    throw new BookingError("A booking can't be moved to another branch.", 422);
  }
  if (court.status !== "active") {
    throw new BookingError("This court is under maintenance.", 409);
  }

  const slotDate = new Date(`${input.date}T00:00:00.000Z`);
  if (bookingSlotStartsAt(slotDate, hhmmToDate(hours[0])).getTime() <= now.getTime()) {
    throw new BookingError("Pick a time that hasn't started yet.", 422);
  }

  const current = sortBy(map(booking.bookingSlots, (s) => dateToHHMM(s.hour)));
  const currentDate = booking.bookingSlots[0]?.slotDate.toISOString().slice(0, 10);
  if (court.id === booking.courtId && input.date === currentDate && isEqual(hours, current)) {
    throw new BookingError("That's the same as your current booking.", 422);
  }

  // The booking's own slots don't count — moving within them is fine.
  const taken = await prisma.bookingSlot.findFirst({
    where: {
      courtId: court.id,
      slotDate,
      hour: { in: map(hours, hhmmToDate) },
      bookingId: { not: booking.id },
    },
  });
  if (taken) throw new BookingError("That time isn't available any more.", 409);

  const priced = await priceBooking(
    {
      date: input.date,
      hours,
      pricingMode: booking.pricingMode as "full_court" | "per_person",
      peopleCount: booking.peopleCount,
      rateTier: undefined,
    },
    court,
  );

  const oldTotal = roundToCents(Number(booking.total));
  const newSubTotal = roundToCents(priced.subTotal);
  // The booking's promo applies to the new session too (user, 2026-10-01): a
  // percent code is re-worked on the new price, any other discount carries
  // over as the same amount — either way capped at the new price.
  const coupon = booking.coupon;
  const keptDiscount =
    coupon?.discountType === "percent"
      ? (newSubTotal * Number(coupon.discountValue)) / 100
      : Number(booking.discountTotal);
  const newDiscountTotal = roundToCents(Math.min(keptDiscount, newSubTotal));
  const newTotal = roundToCents(newSubTotal - newDiscountTotal);
  const difference = roundToCents(newTotal - oldTotal);

  // The customer's pick decides the whole amount (2026-10-16) — no
  // credit-first split. Unpicked (the quote) leaves both at 0.
  const customer = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
  const creditBalance = roundToCents(Math.max(Number(customer.creditBalance), 0));
  const creditApplied = difference > 0 && input.payWith === "credits" ? difference : 0;
  const bankDue = difference > 0 && input.payWith === "khqr" ? difference : 0;

  return {
    booking,
    court,
    hours,
    slotDate,
    priced,
    oldTotal,
    newSubTotal,
    newDiscountTotal,
    newTotal,
    difference,
    creditApplied,
    bankDue,
    creditBalance,
    modificationsLeft: eligibility.modificationsLeft,
  };
}

/** What a change would cost — read-only, for the Modify screen. */
export async function quoteModification(
  bookingId: bigint,
  customerId: bigint,
  input: Pick<ModifyBookingInput, "courtId" | "date" | "hours" | "payWith">,
  now: Date = new Date(),
) {
  const p = await prepareModification(bookingId, customerId, input, now);
  return {
    oldTotal: p.oldTotal,
    newSubTotal: p.newSubTotal,
    newDiscountTotal: p.newDiscountTotal,
    newTotal: p.newTotal,
    difference: p.difference,
    creditBalance: p.creditBalance,
    modificationsLeft: p.modificationsLeft,
  };
}

/**
 * The new session as stored on the modification row: each slot already priced
 * when the change was asked, so applying it later (after an ABA payment)
 * never re-prices — the customer pays exactly what they were quoted.
 */
type ModificationSession = {
  rateTier: string;
  slots: { hour: string; courtSlotId: string; rate: number; amount: number }[];
};

export const MODIFICATION_DEBIT_ACTION = "Booking modification";
export const MODIFICATION_REFUND_ACTION = "Booking modification refund";

/**
 * Applies a recorded modification inside the caller's transaction, by
 * replacing the booking: the old row is cancelled as it was paid, a new row
 * with the same number takes the session and the money.
 *
 * Every check runs before the first write, so a refusal (`ok: false`) leaves
 * nothing to roll back — the settlement uses that to credit the customer
 * instead. The booking update is claimed on `modificationCount` (it acts as a
 * version), so two applies racing for one booking can't both win. A slot
 * taken after the check still fails on the unique slot index (P2002) and
 * throws, as does a credit debit the balance no longer covers; the caller's
 * transaction rolls back either way.
 */
export async function applyModificationTx(
  tx: Prisma.TransactionClient,
  mod: BookingModification,
  options: { now: Date },
): Promise<{ ok: true; newBookingId: bigint } | { ok: false; reason: string }> {
  const booking = await tx.booking.findUnique({
    where: { id: mod.bookingId },
    include: { bookingSlots: true },
  });
  if (!booking) return { ok: false, reason: "Booking not found." };

  const eligibility = modificationEligibility(booking, options.now);
  if (!eligibility.ok) return eligibility;

  if (roundToCents(Number(booking.total)) !== roundToCents(Number(mod.oldTotal))) {
    return { ok: false, reason: "This booking changed since the price was worked out." };
  }

  const overtaken = await tx.bookingModification.findFirst({
    where: {
      bookingId: mod.bookingId,
      id: { not: mod.id },
      status: { in: [...DONE_MODIFICATION_STATUSES] },
      appliedAt: { gt: mod.createdAt },
    },
  });
  if (overtaken) return { ok: false, reason: "This booking was changed again in the meantime." };

  const session = mod.hours as unknown as ModificationSession;
  const hourDates = map(session.slots, (s) => hhmmToDate(s.hour));
  const taken = await tx.bookingSlot.findFirst({
    where: {
      courtId: mod.courtId,
      slotDate: mod.slotDate,
      hour: { in: hourDates },
      bookingId: { not: mod.bookingId },
    },
  });
  if (taken) return { ok: false, reason: "That time isn't available any more." };

  // Staff can close the court or block an hour while a payment is open.
  const court = await tx.court.findUnique({ where: { id: mod.courtId } });
  if (!court || court.status !== "active") {
    return { ok: false, reason: "This court is under maintenance." };
  }
  const blocked = await tx.courtSlotBlock.findFirst({
    where: { courtId: mod.courtId, slotDate: mod.slotDate, hour: { in: hourDates } },
  });
  if (blocked) return { ok: false, reason: "That time is blocked for maintenance." };

  // Claimed on `modificationCount` (it acts as a version), so two applies
  // racing for one booking can't both win. The old row keeps everything it
  // was paid with — only its status and why.
  const claimed = await tx.booking.updateMany({
    where: { id: mod.bookingId, status: "paid", modificationCount: booking.modificationCount },
    data: { status: "cancelled", cancelReason: MODIFIED_CANCEL_REASON },
  });
  if (claimed.count === 0) {
    return { ok: false, reason: "This booking was changed again in the meantime." };
  }
  // Released before the replacement's slots go in, so moving within the
  // booking's own hours doesn't collide with itself.
  await tx.bookingSlot.deleteMany({ where: { bookingId: mod.bookingId } });

  const oldTotal = roundToCents(Number(mod.oldTotal));
  const newTotal = roundToCents(Number(mod.newTotal));
  const creditApplied = roundToCents(Number(mod.creditApplied));
  const bankDue = roundToCents(Number(mod.bankDue));

  // The replacement's method is how this change was paid (2026-10-22): a
  // Credit booking changed with KHQR reads KHQR. Nothing extra paid (cheaper
  // or same price) keeps the old booking's method.
  const changeMethodCode = bankDue > 0 ? "khqr" : creditApplied > 0 ? WALKIN_CREDIT_METHOD_CODE : null;
  const paymentMethodId = changeMethodCode
    ? (await tx.paymentMethod.findUniqueOrThrow({ where: { code: changeMethodCode } })).id
    : booking.paymentMethodId;

  const replacement = await tx.booking.create({
    data: {
      no: booking.no,
      // Written from the court so the copy can't drift (always the same
      // branch today — prepareModification refuses a move).
      branchId: court.branchId,
      customerId: booking.customerId,
      courtId: mod.courtId,
      trainerId: booking.trainerId,
      couponId: booking.couponId,
      paymentMethodId,
      pricingMode: booking.pricingMode,
      rateTier: session.rateTier,
      peopleCount: booking.peopleCount,
      billedPeople: booking.billedPeople,
      source: booking.source,
      internalNote: booking.internalNote,
      subTotal: Number(mod.newSubTotal),
      discountTotal: Number(mod.newDiscountTotal),
      total: Number(mod.newTotal),
      status: "paid",
      modifiedFromId: booking.id,
      modificationCount: booking.modificationCount + 1,
      // Keep the original created time (user, 2026-10-16) so the change keeps
      // its place in My Bookings and isn't a "just now" row in the admin feed.
      createdAt: booking.createdAt,
    },
  });

  await tx.bookingSlot.createMany({
    data: session.slots.map((s, i) => ({
      bookingId: replacement.id,
      courtSlotId: BigInt(s.courtSlotId),
      courtId: mod.courtId,
      slotDate: mod.slotDate,
      hour: hourDates[i],
      rate: s.rate,
      amount: s.amount,
    })),
  });

  // What paid for the replacement: the old booking's money carried over (up
  // to the new total), then this change's Credit or KHQR part.
  const parts: [string, number][] = [
    [CARRIED_METHOD_CODE, roundToCents(Math.min(oldTotal, newTotal))],
    [WALKIN_CREDIT_METHOD_CODE, creditApplied],
    ["khqr", bankDue],
  ];
  for (const [code, amount] of parts) {
    if (amount <= 0) continue;
    const method = await tx.paymentMethod.findUniqueOrThrow({ where: { code } });
    await tx.bookingPaymentAllocation.create({
      data: {
        bookingId: replacement.id,
        paymentMethodId: method.id,
        couponId: null,
        amount,
        status: "confirmed",
        isActive: true,
      },
    });
  }

  if (creditApplied > 0) {
    await debitCustomerCreditTx(tx, mod.customerId, creditApplied, {
      action: MODIFICATION_DEBIT_ACTION,
      bookingId: replacement.id,
    });
  }
  const difference = roundToCents(Number(mod.difference));
  if (difference < 0) {
    await refundCustomerCreditTx(tx, mod.customerId, -difference, {
      action: MODIFICATION_REFUND_ACTION,
      bookingId: replacement.id,
    });
  }
  // The difference paid through ABA belongs to the replacement's receipt;
  // the old booking's own payment stays where it is, still paid.
  if (mod.paymentId) {
    await tx.payment.update({ where: { id: mod.paymentId }, data: { bookingId: replacement.id } });
  }

  // One active redemption per chain, so coupon usage counts don't grow; the
  // replacement's records what the coupon takes off the new price.
  if (booking.couponId) {
    const redemption = await tx.couponRedemption.findFirst({
      where: { bookingId: booking.id, isActive: true },
    });
    if (redemption) {
      await tx.couponRedemption.update({ where: { id: redemption.id }, data: { isActive: false } });
      await tx.couponRedemption.create({
        data: {
          couponId: redemption.couponId,
          bookingId: replacement.id,
          customerId: redemption.customerId,
          discountAmount: Number(mod.newDiscountTotal),
          isActive: true,
        },
      });
    }
  }

  await tx.bookingModification.update({
    where: { id: mod.id },
    data: {
      status: doneModificationStatus(Number(mod.difference)),
      appliedAt: options.now,
      newBookingId: replacement.id,
      // The session moved from — the old slots were released above, so this
      // is the only record left of when the booking was.
      fromSlotDate: booking.bookingSlots[0]?.slotDate ?? null,
      fromHours: sortBy(map(booking.bookingSlots, (s) => dateToHHMM(s.hour))),
    },
  });
  return { ok: true, newBookingId: replacement.id };
}

function isUniqueConstraintError(e: unknown) {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";
}

/**
 * Confirms a change. Cheaper, equal, or paid with Credit → applied now in one
 * transaction. Paid with KHQR → a pending modification plus an ABA checkout
 * for the whole extra; the booking is untouched until settlePayment applies it.
 */
export async function requestModification(
  bookingId: bigint,
  customerId: bigint,
  input: ModifyBookingInput,
  now: Date = new Date(),
) {
  const p = await prepareModification(bookingId, customerId, input, now);

  if (p.difference > 0 && !input.payWith) {
    throw new BookingError("Choose how to pay.", 422);
  }
  // Same words the Mini App shows under the Credit row on a new booking.
  if (p.creditApplied > 0 && p.creditBalance < p.creditApplied) {
    throw new BookingError("Not enough credits balance", 422);
  }

  const session: ModificationSession = {
    rateTier: p.priced.rateTier,
    slots: p.priced.slots.map((s) => ({
      hour: dateToHHMM(s.hour),
      courtSlotId: s.courtSlotId.toString(),
      rate: Number(s.rate),
      amount: Number(s.amount),
    })),
  };
  const record = {
    bookingId,
    customerId,
    courtId: p.court.id,
    slotDate: p.slotDate,
    hours: session,
    oldTotal: p.oldTotal,
    newSubTotal: p.newSubTotal,
    newDiscountTotal: p.newDiscountTotal,
    newTotal: p.newTotal,
    difference: p.difference,
    creditApplied: p.creditApplied,
    bankDue: p.bankDue,
    status: "pending",
  };

  if (p.bankDue > 0) {
    const payment = await createModificationPayment({
      bookingId,
      customerId,
      courtTotal: p.newSubTotal,
      discountTotal: p.newDiscountTotal,
      amount: p.bankDue,
      paymentOption: input.paymentOption ?? "abapay_khqr",
      record: (paymentId) =>
        prisma.bookingModification.create({ data: { ...record, paymentId } }),
    });
    return {
      status: "pending" as const,
      difference: p.difference,
      creditApplied: p.creditApplied,
      bankDue: p.bankDue,
      payment,
    };
  }

  try {
    const { modification, newBookingId } = await prisma.$transaction(async (tx) => {
      const mod = await tx.bookingModification.create({ data: record });
      const applied = await applyModificationTx(tx, mod, { now });
      if (!applied.ok) throw new BookingError(applied.reason, 409);
      return { modification: mod, newBookingId: applied.newBookingId };
    }, BOOKING_TRANSACTION_OPTIONS);
    return {
      status: "applied" as const,
      modificationId: modification.id,
      newBookingId,
      difference: p.difference,
      creditApplied: p.creditApplied,
      refunded: p.difference < 0 ? -p.difference : 0,
    };
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      throw new BookingError("That time was just taken. Pick another.", 409);
    }
    if (e instanceof InsufficientCreditError) {
      throw new BookingError("Your credit balance changed. Please try again.", 409);
    }
    throw e;
  }
}
