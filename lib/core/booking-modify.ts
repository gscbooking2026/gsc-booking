import { z } from "zod";
import { every, filter, find, map, partition, sortBy } from "lodash-es";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { dateToHHMM, hhmmToDate, venueWallClockToInstant } from "@/lib/time";
import {
  BOOKING_TRANSACTION_OPTIONS,
  BookingError,
  CUSTOMER_CANCELLATION_WINDOW_HOURS,
  bookingSlotStartsAt,
  customerBookingInputSchema,
  isBookingNoConflict,
  isUniqueConstraintError,
  priceBooking,
  walkInBookingInputSchema,
} from "./bookings";
import {
  debitCustomerCreditTx,
  InsufficientCreditError,
  refundCustomerCreditTx,
} from "./customers";
import {
  MAX_BOOKING_MODIFICATIONS,
  MODIFICATIONS_SELECT,
  isActiveVersion,
  type PreviousSession,
} from "./booking-versions";
import { couponDiscount } from "./coupon-rules";
import {
  type AddOnLine,
  type AddOnPriceUnit,
  bookingHoursOf,
  bookingPriceBreakdown,
  bookingTotalsWithAddOns,
  buildAddOnLines,
  repriceAddOnLines,
} from "./add-on-rules";
import { listBranchAddOns } from "./add-ons";
import { roundToCents } from "./money";
import { creditAllOrNothing } from "./payment-split";
// A cycle (payments.ts imports settleModificationTx from here): safe, as
// neither module touches the other's exports at load time.
import { createBookingPayment, releaseBookingHold } from "./payments";

// Lives in booking-versions (a light module) so the Telegram notice can read
// it without importing this one; re-exported for existing callers.
export { MAX_BOOKING_MODIFICATIONS };

export const modifyBookingInputSchema = customerBookingInputSchema
  // Add-ons can be changed on modify since 2026-11-21: `addOns` left out =
  // keep the booking's as booked; sent = the new list (see priceModification).
  // A change moves one booking, so it names one court (2026-12-04: the
  // customer schema books `courtIds`).
  .omit({ redeemCode: true, courtIds: true })
  .extend({
    courtId: walkInBookingInputSchema.shape.courtId,
    payWith: z.enum(["credits", "khqr"]).optional(),
    paymentOption: z.enum(["abapay_khqr", "abapay_khqr_deeplink"]).optional(),
  });
export type ModifyBookingInput = z.infer<typeof modifyBookingInputSchema>;

export type ModifyBlock =
  | "not_paid"
  | "not_mini_app"
  | "limit_reached"
  | "too_late"
  | "change_in_progress";

const BLOCK_MESSAGES: Record<ModifyBlock, string> = {
  too_late: "Changes close 2 hours before the session. Call the front desk.",
  limit_reached: "This booking was already changed 2 times.",
  change_in_progress: "A change is already being paid.",
  not_paid: "Only a paid Mini App booking can be changed.",
  not_mini_app: "Only a paid Mini App booking can be changed.",
};

const HOUR_MS = 3_600_000;

/** Why this booking can't be changed right now, or null when it can. */
export function modifyBlockFor(
  b: {
    status: string;
    source: string;
    modifiedCount: number;
    startsAt: Date | null;
    hasOpenAttempt: boolean;
  },
  now: Date,
): ModifyBlock | null {
  if (b.status !== "paid") return "not_paid";
  if (b.source !== "mini_app") return "not_mini_app";
  if (b.modifiedCount >= MAX_BOOKING_MODIFICATIONS) return "limit_reached";
  if (b.hasOpenAttempt) return "change_in_progress";
  if (
    b.startsAt &&
    now.getTime() > b.startsAt.getTime() - CUSTOMER_CANCELLATION_WINDOW_HOURS * HOUR_MS
  ) {
    return "too_late";
  }
  return null;
}

export type ModifyQuote = {
  subTotal: number;
  discount: number;
  newTotal: number;
  oldTotal: number;
  /** newTotal - oldTotal: positive = customer pays, negative = refund to credit. */
  due: number;
  promoCode: string | null;
  creditBalance: number;
  creditCovers: boolean;
  changesLeft: number;
  /** The booking's add-ons as the new version will carry them: per-hour lines
   *  re-priced for the new length (2026-11-18), the rest as booked. */
  addOns: {
    name: string;
    quantity: number;
    amount: number;
    priceUnit: AddOnPriceUnit;
    hours: number | null;
  }[];
};

/**
 * The quote plus what applying it needs: the booking being changed and the
 * priced slots of the new selection. One function so the quote the customer
 * sees and the change that gets written can never price differently.
 */
async function priceModification(
  bookingId: bigint,
  customerId: bigint,
  input: ModifyBookingInput,
) {
  const booking = await prisma.booking.findFirst({
    where: { id: bookingId, customerId },
    include: {
      coupon: true,
      court: { select: { courtTypeId: true } },
      bookingSlots: { orderBy: [{ slotDate: "asc" }, { hour: "asc" }] },
      bookingAddOns: { orderBy: { id: "asc" } },
      ...MODIFICATIONS_SELECT,
    },
  });
  if (!booking || !isActiveVersion(booking)) {
    throw new BookingError("Booking not found.", 404);
  }

  const openAttempts = await prisma.booking.count({
    where: { referenceBookingId: booking.id, status: "pending" },
  });
  const first = booking.bookingSlots[0];
  const block = modifyBlockFor(
    {
      status: booking.status,
      source: booking.source,
      modifiedCount: booking.modifiedCount,
      startsAt: first ? bookingSlotStartsAt(first.slotDate, first.hour) : null,
      hasOpenAttempt: openAttempts > 0,
    },
    new Date(),
  );
  if (block) throw new BookingError(BLOCK_MESSAGES[block], 409);

  const hours = sortBy(input.hours);
  // A "change" to the very same session with the same add-ons would burn one
  // of the customer's changes for nothing (the Mini App already blocks it
  // before asking). Changing only the add-ons is a change (2026-11-21).
  if (
    BigInt(input.courtId) === booking.courtId &&
    first != null &&
    input.date === first.slotDate.toISOString().slice(0, 10) &&
    input.peopleCount === booking.peopleCount &&
    hours.join(",") === map(booking.bookingSlots, (s) => dateToHHMM(s.hour)).sort().join(",") &&
    sameAddOns(booking.bookingAddOns, input.addOns)
  ) {
    throw new BookingError("Pick a different time or court.", 422);
  }

  const court = await prisma.court.findUnique({
    where: { id: BigInt(input.courtId) },
  });
  if (!court || court.deletedAt || !court.isActive)
    throw new BookingError("Court not found.", 404);
  if (court.status !== "active")
    throw new BookingError("This court is under maintenance.", 409);
  if (court.branchId !== booking.branchId)
    throw new BookingError("The branch can't be changed.", 422);
  if (court.courtTypeId !== booking.court.courtTypeId)
    throw new BookingError("The court type can't be changed.", 422);

  // The new start only has to be a time that hasn't passed, as on a new
  // booking (2026-11-16). The 2 h cutoff applies to the current session only.
  const newStart = venueWallClockToInstant(input.date, hours[0]);
  if (newStart.getTime() < Date.now()) {
    throw new BookingError("Pick a time that hasn't passed yet.", 422);
  }

  // The customer never picks a rate tier; the date implies it.
  const pricing = await priceBooking(
    { ...input, hours, rateTier: undefined },
    court,
  );
  // Add-ons (2026-11-21, as the staff edit in bookings.ts): left out = the
  // booking's ride along at their booked price; sent = the new list, where
  // lines the booking already has keep their booked price/name/coupon
  // flag/unit and new ones are priced from the branch's current list.
  // Per-hour lines follow the new length either way. One the branch no
  // longer offers can be kept or lowered, never raised. A coupon only
  // reaches the coupon-applicable ones.
  const bookingHours = bookingHoursOf(hours.length);
  const bookedLines: AddOnLine[] = repriceAddOnLines(
    map(booking.bookingAddOns, (l) => ({
      addOnId: l.addOnId,
      name: l.name,
      price: Number(l.price),
      quantity: l.quantity,
      amount: Number(l.amount),
      couponApplicable: l.couponApplicable,
      priceUnit: l.priceUnit as AddOnPriceUnit,
      hours: l.hours === null ? null : Number(l.hours),
    })),
    bookingHours,
  );
  let addOnLines = bookedLines;
  if (input.addOns) {
    const booked = map(bookedLines, (l) => ({
      id: l.addOnId,
      name: l.name,
      price: l.price,
      couponApplicable: l.couponApplicable,
      priceUnit: l.priceUnit,
    }));
    const offeredNow = await listBranchAddOns(booking.branchId);
    const offered = filter(offeredNow, (a) => !find(booked, (b) => b.id === a.id));
    const built = buildAddOnLines(input.addOns, [...booked, ...offered], bookingHours);
    if (!built.ok) throw new BookingError(built.reason, 422);
    for (const line of built.lines) {
      const was = find(bookedLines, (l) => l.addOnId === line.addOnId);
      const stillOffered = find(offeredNow, (a) => a.id === line.addOnId);
      if (was && !stillOffered && line.quantity > was.quantity) {
        throw new BookingError(`${line.name} isn't offered any more — you can keep or remove it.`, 422);
      }
    }
    addOnLines = built.lines;
  }
  const { subTotal, couponBase } = bookingTotalsWithAddOns(pricing.subTotal, addOnLines);

  const taken = await prisma.bookingSlot.findFirst({
    where: {
      courtId: court.id,
      slotDate: new Date(`${input.date}T00:00:00.000Z`),
      hour: { in: map(hours, hhmmToDate) },
      bookingId: { not: booking.id },
    },
    select: { id: true },
  });
  if (taken) throw new BookingError("That slot was just taken — pick another.", 409);

  // The booking's own voucher, re-applied with no eligibility checks. Percent
  // is re-worked at the coupon's rate on the new subtotal; fixed keeps the
  // amount this booking was actually given (its stored discount — not the
  // coupon's value today, which staff may have edited since), capped at the
  // new subtotal.
  const coupon = booking.coupon;
  const discount = coupon
    ? couponDiscount(
        coupon.discountType === "percent"
          ? { discountType: "percent", discountValue: Number(coupon.discountValue) }
          : { discountType: "fixed", discountValue: Number(booking.discountTotal) },
        couponBase,
      )
    : 0;
  const newTotal = roundToCents(subTotal - discount);
  const oldTotal = Number(booking.total);
  const due = roundToCents(newTotal - oldTotal);

  const customer = await prisma.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { creditBalance: true },
  });
  const creditBalance = Number(customer.creditBalance);

  const quote: ModifyQuote = {
    subTotal,
    discount,
    newTotal,
    oldTotal,
    due,
    promoCode: coupon ? coupon.redeemCode : null,
    creditBalance,
    creditCovers: due <= 0 || creditAllOrNothing(due, creditBalance).bankDue === 0,
    changesLeft: MAX_BOOKING_MODIFICATIONS - booking.modifiedCount,
    addOns: map(addOnLines, (l) => ({
      name: l.name,
      quantity: l.quantity,
      amount: l.amount,
      priceUnit: l.priceUnit,
      hours: l.hours,
    })),
  };
  return { quote, booking, court, pricing, addOnLines };
}

type PricedModification = Awaited<ReturnType<typeof priceModification>>;

/** Whether the requested add-ons are exactly the booking's (same add-ons, same
 *  quantities). Left out of the request = unchanged. */
function sameAddOns(
  booked: { addOnId: bigint; quantity: number }[],
  picks: ModifyBookingInput["addOns"],
): boolean {
  if (!picks) return true;
  const key = (rows: { id: string; quantity: number }[]) =>
    map(sortBy(rows, "id"), (r) => `${r.id}:${r.quantity}`).join(",");
  return (
    key(map(booked, (l) => ({ id: l.addOnId.toString(), quantity: l.quantity }))) ===
    key(map(picks, (p) => ({ id: p.addOnId, quantity: p.quantity })))
  );
}

/**
 * Read-only price for changing a paid booking. Re-prices the new selection,
 * re-applies the booking's own voucher (the fixed amount it was given, or the
 * percent re-worked on the new subtotal) without the eligibility checks a fresh code needs, and
 * returns the difference against what was paid. The unique index on booking
 * slots stays the real double-booking guarantee at write time.
 */
export async function quoteBookingModification(
  bookingId: bigint,
  customerId: bigint,
  input: ModifyBookingInput,
): Promise<ModifyQuote> {
  return (await priceModification(bookingId, customerId, input)).quote;
}

export type ModifyResult =
  | { status: "applied"; bookingId: bigint; due: number; refunded: number; debited: number }
  | {
      status: "pending";
      bookingId: bigint;
      due: number;
      /** `deeplink` is ABA's app link, present only for the phone path. */
      payment: { tranId: string; expiresAt: Date; deeplink: string | null };
    };

const CHANGED_MEANWHILE = "This booking was changed in the meantime.";
const SLOT_TAKEN = "That slot was just taken — pick another.";

/**
 * Retires the old version once its replacement row exists: claims it
 * `paid -> modified` (conditional on the version the caller priced, so two
 * racing changes can't both win), frees its court hours, and moves the
 * voucher redemption to the new row with the re-worked discount. Runs inside
 * the caller's transaction — the apply-now path here and the KHQR settle path
 * both call it, and either way it commits or rolls back with the rest.
 *
 * The session the old row held is kept on it as `previous_session` (written
 * by the claim itself, before its slots go), so the version history and the
 * change notice can still say what it was.
 */
export async function finalizeModificationTx(
  tx: Prisma.TransactionClient,
  old: { id: bigint; modifiedCount: number; discountTotal: Prisma.Decimal | number },
  newBookingId: bigint,
  newDiscount: number,
): Promise<void> {
  const oldSlots = await tx.bookingSlot.findMany({
    where: { bookingId: old.id },
    orderBy: [{ slotDate: "asc" }, { hour: "asc" }],
    select: { courtId: true, slotDate: true, hour: true, court: { select: { code: true } } },
  });
  const first = oldSlots[0];
  const previousSession: PreviousSession | null = first
    ? {
        courtId: first.courtId.toString(),
        courtCode: first.court.code,
        date: first.slotDate.toISOString().slice(0, 10),
        hours: map(oldSlots, (s) => dateToHHMM(s.hour)),
      }
    : null;

  const claimed = await tx.booking.updateMany({
    where: { id: old.id, status: "paid", modifiedCount: old.modifiedCount },
    // `cancelled`, not `modified` (2026-11-17): the newer row pointing back is
    // what marks it replaced (REPLACED_BOOKING_WHERE).
    data: { status: "cancelled", ...(previousSession ? { previousSession } : {}) },
  });
  if (claimed.count === 0) throw new BookingError(CHANGED_MEANWHILE, 409);

  await tx.bookingSlot.deleteMany({ where: { bookingId: old.id } });

  // The voucher use MOVES with the booking: the coupon usage report counts
  // every redemption row (active or not), so a change must not add one —
  // one booking, one use, however many times it's changed. Only the active
  // row moves; cancelling the active version later deactivates it there.
  // Its amount moves by the change in this booking's discount: a multi-court
  // checkout's row (on its first booking) holds the whole checkout's
  // discount (2026-12-04). For one court the two are the same.
  await tx.couponRedemption.updateMany({
    where: { bookingId: old.id, isActive: true },
    data: {
      bookingId: newBookingId,
      discountAmount: { increment: roundToCents(newDiscount - Number(old.discountTotal)) },
    },
  });
}

/**
 * Changes a paid Mini App booking. Same price, cheaper (difference back to
 * credit) or more paid by credit is applied now in one transaction; more paid
 * by KHQR holds the extra hours and starts a payment (startKhqrModification).
 *
 * The quote runs outside the transaction (it's all reads); inside, the claim
 * on the old row, the unique index on booking slots and the credit balance
 * guard are what keep a race from writing a wrong result.
 */
export async function modifyCustomerBooking(
  bookingId: bigint,
  customerId: bigint,
  input: ModifyBookingInput,
): Promise<ModifyResult> {
  const priced = await priceModification(bookingId, customerId, input);
  const { quote } = priced;
  const due = quote.due;

  if (due > 0 && !input.payWith) throw new BookingError("Choose how to pay.", 422);
  if (due > 0 && input.payWith === "khqr") {
    return startKhqrModification(priced, input, customerId);
  }

  const { booking: old, pricing } = priced;
  const refunded = due < 0 ? roundToCents(-due) : 0;
  const debited = due > 0 ? due : 0;

  try {
    return await prisma.$transaction(async (tx) => {
      // 1. The new version, without slots: `(no, modifiedCount + 1)` never
      //    collides with the old row, but its hours may until they're freed.
      const created = await createNewVersionTx(tx, priced, input, "paid");

      // 2. Retire the old version and free its hours.
      await finalizeModificationTx(tx, old, created.id, quote.discount);

      // 3. The new hours — overlapping ones are free now that the old are gone.
      try {
        await tx.bookingSlot.createMany({
          data: map(pricing.slots, (slot) => ({
            ...slot,
            bookingId: created.id,
            trainerId: old.trainerId,
          })),
        });
      } catch (e) {
        if (isUniqueConstraintError(e)) throw new BookingError(SLOT_TAKEN, 409);
        throw e;
      }

      // 4. Money.
      if (refunded > 0) {
        await refundCustomerCreditTx(tx, customerId, refunded, {
          action: "Booking modified — difference refunded",
          bookingId: created.id,
        });
      }
      if (debited > 0) {
        await debitCustomerCreditTx(tx, customerId, debited, {
          action: "Booking modified — paid difference",
          bookingId: created.id,
        });
      }

      return { status: "applied" as const, bookingId: created.id, due, refunded, debited };
    }, BOOKING_TRANSACTION_OPTIONS);
  } catch (e) {
    // Matched by type, never by message (see createWalkInBooking).
    if (e instanceof InsufficientCreditError) {
      throw new BookingError("Not enough credits balance", 422);
    }
    throw e;
  }
}

/**
 * Inserts the new version of a booking, without slots: `(no, modifiedCount
 * + 1)` never collides with the old row, but its hours may until they're
 * freed. `paid` when the change applies now; `pending` while a KHQR payment
 * for the difference is open. Losing the `(no, modified_count)` unique index
 * means another change of the same version got there first.
 */
async function createNewVersionTx(
  tx: Prisma.TransactionClient,
  priced: PricedModification,
  input: ModifyBookingInput,
  status: "paid" | "pending",
): Promise<{ id: bigint }> {
  const { booking: old, court, pricing, quote, addOnLines } = priced;
  // Recalculated for the new session, never copied from the old row (2026-11-26).
  const price = bookingPriceBreakdown(pricing.subTotal, addOnLines, quote.discount);
  try {
    return await tx.booking.create({
      data: {
        no: old.no,
        customerId: old.customerId,
        branchId: old.branchId,
        courtId: court.id,
        trainerId: old.trainerId,
        couponId: old.couponId,
        // How it was paid stays the old version's: a credit-paid
        // difference shows from the ledger, as with a split.
        paymentMethodId: old.paymentMethodId,
        pricingMode: pricing.pricingMode,
        rateTier: pricing.rateTier,
        peopleCount: input.peopleCount,
        billedPeople: pricing.pricingMode === "per_person" ? input.peopleCount : 1,
        // Court + the add-ons carried over (quote.subTotal), not the court alone.
        subTotal: quote.subTotal,
        discountTotal: quote.discount,
        total: quote.newTotal,
        bookingAmount: price.bookingAmount,
        addOnsAmount: price.addOnsAmount,
        bookingDiscount: price.bookingDiscount,
        addOnsDiscount: price.addOnsDiscount,
        bookingTotal: price.bookingTotal,
        addOnsTotal: price.addOnsTotal,
        status,
        source: "mini_app",
        createdBy: null,
        internalNote: null,
        // The customer's note stays with the booking (2026-11-20) unless the
        // change sends one; sent empty clears it (2026-12-15).
        customerNote:
          input.customerNote === undefined ? old.customerNote : input.customerNote || null,
        cancelReason: null,
        cancelNote: null,
        referenceBookingId: old.id,
        modifiedCount: old.modifiedCount + 1,
        // The add-ons as priced above: kept lines at their booked price (a
        // per-hour one's hours/amount follow the new length), new ones at
        // today's (2026-11-21).
        bookingAddOns: {
          create: map(addOnLines, (l) => ({
            addOnId: l.addOnId,
            name: l.name,
            price: l.price,
            quantity: l.quantity,
            amount: l.amount,
            couponApplicable: l.couponApplicable,
            priceUnit: l.priceUnit,
            hours: l.hours,
          })),
        },
      },
      select: { id: true },
    });
  } catch (e) {
    if (isBookingNoConflict(e)) throw new BookingError(CHANGED_MEANWHILE, 409);
    throw e;
  }
}

/**
 * One half-hour the new version shares with the old (same court, date and
 * hour), priced at the NEW rate. Held by the old booking while the KHQR
 * payment is open and moved to the new one when it settles; until then it
 * lives only on the payment, as `attributes.modify.sharedSlots`.
 *
 * `courtSlotId` is carried as well: `booking_slots.court_slot_id` is NOT
 * NULL, and this is the rule the hour was priced from at checkout.
 */
export type SharedSlot = {
  courtSlotId: string;
  courtId: string;
  slotDate: string; // YYYY-MM-DD
  hour: string; // HH:MM
  rate: number;
  amount: number;
  trainerId: string | null;
};

const ID = z.string().regex(/^\d+$/);
const sharedSlotSchema = z.object({
  courtSlotId: ID,
  courtId: ID,
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hour: z.string().regex(/^\d{2}:\d{2}$/),
  rate: z.number().nonnegative(),
  amount: z.number().nonnegative(),
  trainerId: ID.nullable(),
});
const modifyAttributesSchema = z.object({
  modify: z.object({ sharedSlots: z.array(sharedSlotSchema) }),
});

/** One key per physical half-hour, as the `booking_slots_slot` index sees it. */
function slotKey(courtId: bigint | string, slotDate: Date | string, hour: Date | string): string {
  const date = typeof slotDate === "string" ? slotDate : slotDate.toISOString().slice(0, 10);
  const hhmm = typeof hour === "string" ? hour : dateToHHMM(hour);
  return `${courtId.toString()}|${date}|${hhmm}`;
}

/**
 * More to pay by KHQR. The change applies only once the money lands
 * (`settleModificationTx`), so for now:
 *
 *  - one transaction checks the old version is still the one priced, then
 *    inserts the new version `pending`, holding only its
 *    EXTRA hours — the ones the old booking doesn't already hold. The shared
 *    hours stay on the old booking, so nobody else can take them, and the
 *    old row is not written at all (no claim, no slot or voucher change; the
 *    voucher redemption moves at settle);
 *  - outside it, the checkout for the difference, carrying the shared hours
 *    at their new price in `attributes.modify.sharedSlots`.
 *
 * If the checkout can't be opened, the hold is released before the error
 * goes back — otherwise the open attempt would block another change ("A
 * change is already being paid.") until the sweep.
 */
async function startKhqrModification(
  priced: PricedModification,
  input: ModifyBookingInput,
  customerId: bigint,
): Promise<ModifyResult> {
  const { booking: old, pricing, quote } = priced;
  const due = quote.due;

  const held = new Set(map(old.bookingSlots, (s) => slotKey(s.courtId, s.slotDate, s.hour)));
  const [sharedPriced, extra] = partition(pricing.slots, (s) =>
    held.has(slotKey(s.courtId, s.slotDate, s.hour)),
  );
  const sharedSlots: SharedSlot[] = map(sharedPriced, (s) => ({
    courtSlotId: s.courtSlotId.toString(),
    courtId: s.courtId.toString(),
    slotDate: s.slotDate.toISOString().slice(0, 10),
    hour: dateToHHMM(s.hour),
    rate: Number(s.rate),
    amount: s.amount,
    trainerId: old.trainerId?.toString() ?? null,
  }));

  const created = await prisma.$transaction(async (tx) => {
    // The quote ran outside this transaction: if the old version was changed
    // or cancelled since, don't open a payment for a change that can only
    // end as credit at settle.
    const stillPaid = await tx.booking.count({
      where: { id: old.id, status: "paid", modifiedCount: old.modifiedCount },
    });
    if (stillPaid === 0) throw new BookingError(CHANGED_MEANWHILE, 409);

    const row = await createNewVersionTx(tx, priced, input, "pending");
    if (extra.length > 0) {
      try {
        await tx.bookingSlot.createMany({
          data: map(extra, (slot) => ({
            ...slot,
            bookingId: row.id,
            trainerId: old.trainerId,
          })),
        });
      } catch (e) {
        if (isUniqueConstraintError(e)) throw new BookingError(SLOT_TAKEN, 409);
        throw e;
      }
    }
    return row;
  }, BOOKING_TRANSACTION_OPTIONS);

  try {
    const payment = await createBookingPayment(
      // The payment's checkout-time snapshot is the difference alone
      // (courtTotal = amount, no discount), so `promisedCredit` reads 0: a
      // change is never a credit split, and the new version's own totals
      // would read as `oldTotal` of credit promised on top.
      [{ id: created.id, subTotal: due, discountTotal: 0, total: due }],
      {
        paymentOption: input.paymentOption ?? "abapay_khqr",
        amount: due,
        attributes: { modify: { sharedSlots } },
      },
      customerId,
    );
    return {
      status: "pending",
      bookingId: created.id,
      due,
      payment: {
        tranId: payment.tranId,
        expiresAt: payment.expiresAt,
        deeplink: payment.abapayDeeplink ?? null,
      },
    };
  } catch (e) {
    try {
      await releaseBookingHold(created.id);
    } catch (releaseError) {
      // The sweep releases it in a few minutes anyway; the checkout's own
      // error is the one the customer needs.
      console.error("[modify] could not release the hold after a failed checkout", {
        bookingId: created.id.toString(),
        error: releaseError instanceof Error ? releaseError.message : releaseError,
      });
    }
    throw e;
  }
}

/**
 * Applies a booking change whose KHQR payment has just been approved. Called
 * by `settlePayment` (lib/core/payments.ts) inside its transaction, right
 * after it claimed the new version `pending -> paid`.
 *
 * Retires the old version (`finalizeModificationTx`: claim `paid ->
 * modified` on the version this change was priced from, free its hours, move
 * the voucher) and then moves the shared hours onto the new version.
 *
 * Returns `"conflict"` — having written nothing — when the old version is no
 * longer there to change (changed or cancelled meanwhile, or no longer
 * holding a shared hour); the caller releases the new version and credits
 * the payment. Malformed `attributes` throw: the transaction rolls back and
 * the payment stays claimable for staff to look at.
 */
export async function settleModificationTx(
  tx: Prisma.TransactionClient,
  payment: {
    id: bigint;
    bookingId: bigint;
    attributes: unknown;
    customerId: bigint;
    amount: number;
  },
): Promise<"applied" | "conflict"> {
  const parsed = modifyAttributesSchema.safeParse(payment.attributes);
  if (!parsed.success) {
    console.error("[modify] change payment has no readable shared slots — refusing to settle", {
      paymentId: payment.id.toString(),
      bookingId: payment.bookingId.toString(),
      error: parsed.error.message,
    });
    throw new Error("Booking change payment is missing its shared slots.");
  }
  const { sharedSlots } = parsed.data.modify;

  const next = await tx.booking.findUniqueOrThrow({
    where: { id: payment.bookingId },
    select: { referenceBookingId: true, modifiedCount: true, discountTotal: true },
  });
  if (next.referenceBookingId == null) {
    throw new Error("settleModificationTx called for a booking that is not a change.");
  }
  const oldId = next.referenceBookingId;

  // Every shared hour must still be the old booking's to hand over. If one
  // isn't, the old version changed under this payment — and inserting it
  // after the delete below could hit someone else's slot and fail the whole
  // settlement on every retry.
  if (sharedSlots.length > 0) {
    const oldSlots = await tx.bookingSlot.findMany({
      where: { bookingId: oldId },
      select: { courtId: true, slotDate: true, hour: true },
    });
    const oldKeys = new Set(map(oldSlots, (s) => slotKey(s.courtId, s.slotDate, s.hour)));
    if (!every(sharedSlots, (s) => oldKeys.has(slotKey(s.courtId, s.slotDate, s.hour)))) {
      return "conflict";
    }
  }

  // The old version's discount: the redemption moves by the change.
  const oldRow = await tx.booking.findUniqueOrThrow({
    where: { id: oldId },
    select: { discountTotal: true },
  });

  try {
    await finalizeModificationTx(
      tx,
      { id: oldId, modifiedCount: next.modifiedCount - 1, discountTotal: oldRow.discountTotal },
      payment.bookingId,
      Number(next.discountTotal),
    );
  } catch (e) {
    // The claim on the old row matched nothing — a 0-row updateMany, not a
    // SQL error, so the transaction is still good to continue.
    if (e instanceof BookingError && e.status === 409) return "conflict";
    throw e;
  }

  if (sharedSlots.length > 0) {
    await tx.bookingSlot.createMany({
      data: map(sharedSlots, (s) => ({
        bookingId: payment.bookingId,
        courtSlotId: BigInt(s.courtSlotId),
        courtId: BigInt(s.courtId),
        slotDate: new Date(`${s.slotDate}T00:00:00.000Z`),
        hour: hhmmToDate(s.hour),
        rate: s.rate,
        amount: s.amount,
        trainerId: s.trainerId == null ? null : BigInt(s.trainerId),
      })),
    });
  }
  return "applied";
}
