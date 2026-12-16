import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { map } from "lodash-es";
import { requireCustomer } from "@/lib/auth/customer-auth";
import {
  BookingError,
  CUSTOMER_CANCELLATION_WINDOW_HOURS,
  bookingSlotStartsAt,
  createCustomerBooking,
  customerBookingInputSchema,
  listBookingChainMoney,
  listCustomerBookings,
  listCustomerBookingsInScope,
} from "@/lib/core/bookings";
import {
  CREDITED_ACTION_BALANCE_SPENT,
  CREDITED_ACTION_HOLD_EXPIRED,
  PaymentError,
  createBookingPayment,
  expireStaleBookingHolds,
} from "@/lib/core/payments";
import {
  MAX_BOOKING_MODIFICATIONS,
  modifyBlockFor,
} from "@/lib/core/booking-modify";
import { notifyBookingConfirmed } from "@/lib/core/booking-notice";
import { dateToHHMM } from "@/lib/time";

// The customer no longer picks a method: the server applies promo, then
// credits, then bills whatever is left to the bank. `paymentOption` is still
// taken because the client cannot know in advance whether a checkout will be
// needed — the balance that decides is read server-side — so it is sent every
// time and used only when there is a remainder to charge.
const createBookingSchema = customerBookingInputSchema.extend({
  paymentOption: z.enum(["abapay_khqr", "abapay_khqr_deeplink"]).optional(),
  // The customer's pick on the payment step (2026-10-05). Optional so an
  // older client keeps the automatic credit-or-KHQR rule.
  payWith: z.enum(["credits", "khqr"]).optional(),
});

/** Ledger rows for a bank payment that went to credit INSTEAD of the
 *  booking — money the booking never received, so not "credit spent" on it. */
const CREDITED_INSTEAD_ACTIONS = new Set([
  CREDITED_ACTION_HOLD_EXPIRED,
  CREDITED_ACTION_BALANCE_SPENT,
]);

/** Credit the booking cost the customer, net: its debits (payment, credit
 *  portion of a split) less any credit given back. Read off the ledger. The
 *  rest of `total` is what the bank took, so the two always sum to the total
 *  the admin shows. */
function creditSpent(booking: {
  total: unknown;
  creditHistoryLogs: { amount: unknown; action: string }[];
}): number {
  const net = -booking.creditHistoryLogs
    .filter((l) => !CREDITED_INSTEAD_ACTIONS.has(l.action))
    .reduce((sum, l) => sum + Number(l.amount), 0);
  const cents = Math.round(net * 100) / 100;
  return Math.min(Math.max(cents, 0), Number(booking.total));
}

type CustomerBookingRow = Awaited<
  ReturnType<typeof listCustomerBookings>
>[number];

/** Payment method codes that paid for a booking: credits first when credit
 *  paid any of it, then the bank methods of a changed booking's other
 *  versions (e.g. a difference paid by KHQR on a credit-paid booking) and the
 *  booking's own method for the rest. Empty for a booking with nothing
 *  recorded (e.g. an older walk-in). */
function paidWithCodes(
  booking: { paymentMethod: { code: string } | null },
  creditApplied: number,
  chainBankCodes: string[] = [],
): string[] {
  const method = booking.paymentMethod?.code;
  const rest = [...new Set([...chainBankCodes, ...(method ? [method] : [])])].filter(
    (code) => !(creditApplied > 0 && code === "credits"),
  );
  return [...(creditApplied > 0 ? ["credits"] : []), ...rest];
}

type ChainMoney = Awaited<ReturnType<typeof listBookingChainMoney>>;

/** One booking as the Mini App's list, card and ticket read it. `chains`
 *  holds the money of every version of a changed booking (by `no`). */
function toCustomerBooking(booking: CustomerBookingRow, now: number, chains: ChainMoney) {
  const startsAt = booking.bookingSlots[0]
    ? bookingSlotStartsAt(
        booking.bookingSlots[0].slotDate,
        booking.bookingSlots[0].hour,
      )
    : null;
  // Same rule cancelCustomerBooking enforces — computed here too so the
  // list view can grey out Cancel before a customer taps and gets refused,
  // rather than only finding out from the error.
  const locked = startsAt
    ? startsAt.getTime() - now <
      CUSTOMER_CANCELLATION_WINDOW_HOURS * 60 * 60 * 1000
    : false;
  // A changed booking's money sits on all its versions; read them all.
  const chain = booking.modifiedCount > 0 && booking.no ? chains.get(booking.no) : undefined;
  const creditApplied = creditSpent(
    chain ? { total: booking.total, creditHistoryLogs: chain.ledger } : booking,
  );

  return {
    id: booking.id.toString(),
    no: booking.no,
    status: booking.status,
    total: Number(booking.total),
    peopleCount: booking.peopleCount,
    courtCode: booking.court.code,
    courtType: booking.court.courtType.name,
    branchName: booking.court.branch.name,
    hours: map(booking.bookingSlots, (slot) => dateToHHMM(slot.hour)),
    startsAt: startsAt ? startsAt.toISOString() : null,
    locked,
    courtId: booking.courtId.toString(),
    branchId: booking.court.branchId.toString(),
    courtTypeId: booking.court.courtTypeId.toString(),
    date: booking.bookingSlots[0]
      ? booking.bookingSlots[0].slotDate.toISOString().slice(0, 10)
      : null,
    sport: booking.court.sports[0]?.sport.name ?? null,
    subTotal: Number(booking.subTotal),
    // Add-on lines (2026-11-18), as booked.
    addOns: map(booking.bookingAddOns, (l) => ({
      // id + unit price: Modify starts its Add-ons step from these (2026-11-21).
      addOnId: l.addOnId.toString(),
      price: Number(l.price),
      name: l.name,
      quantity: l.quantity,
      amount: Number(l.amount),
      priceUnit: l.priceUnit,
      hours: l.hours === null ? null : Number(l.hours),
    })),
    discount: Number(booking.discountTotal),
    promoCode: booking.coupon?.redeemCode ?? null,
    promoName: booking.coupon?.name ?? null,
    // The customer's own note from booking (2026-11-20).
    customerNote: booking.customerNote,
    // Every method that paid a part, so a split reads "Credits + ABA".
    paidWith: paidWithCodes(booking, creditApplied, chain?.bankCodes),
    creditApplied,
    // Modify (2026-11-12): how often it changed, how many changes are left,
    // why it can't be changed right now (null = it can), and the row it
    // replaced.
    modifiedCount: booking.modifiedCount,
    changesLeft: Math.max(MAX_BOOKING_MODIFICATIONS - booking.modifiedCount, 0),
    modifyBlock: modifyBlockFor(
      {
        status: booking.status,
        source: booking.source,
        modifiedCount: booking.modifiedCount,
        startsAt,
        hasOpenAttempt: booking.modifications.length > 0,
      },
      new Date(now),
    ),
    referenceBookingId: booking.referenceBookingId?.toString() ?? null,
  };
}

/** My Bookings' Past tab is paged (2026-10-21); 20 is its page size. */
const scopeQuerySchema = z.object({
  scope: z.enum(["upcoming", "past"]),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export async function GET(req: NextRequest) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  // Opportunistic: ends any lapsed hold — including a booking change whose
  // KHQR payment ran out — before the list is read, so its `modifyBlock`
  // doesn't say "A change is being paid" forever. A failure here must never
  // block the list; the sweep runs again on the next call either way.
  try {
    await expireStaleBookingHolds();
  } catch (e) {
    console.error(
      "[bookings] expireStaleBookingHolds failed opportunistically",
      e,
    );
  }

  const now = Date.now();
  const customerId = BigInt(session.customerId);

  // `?scope=upcoming` (every upcoming booking) or `?scope=past&offset&limit`
  // (one page): My Bookings' two tabs. Without `scope`, the full list —
  // Home and the ticket still read that.
  const params = req.nextUrl.searchParams;
  if (params.has("scope")) {
    const parsed = scopeQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid query" }, { status: 400 });
    }
    const { scope, offset, limit } = parsed.data;
    const { bookings, total } = await listCustomerBookingsInScope(
      customerId,
      scope,
      scope === "past" ? { skip: offset, take: limit } : undefined,
    );
    const chains = await listBookingChainMoney(customerId, bookings);
    return NextResponse.json({
      bookings: map(bookings, (booking) => toCustomerBooking(booking, now, chains)),
      total,
    });
  }

  const bookings = await listCustomerBookings(customerId);
  const chains = await listBookingChainMoney(customerId, bookings);

  return NextResponse.json({
    bookings: map(bookings, (booking) => toCustomerBooking(booking, now, chains)),
  });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const parsed = createBookingSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }

  const { paymentOption, payWith, ...bookingInput } = parsed.data;

  // Opportunistic: frees up any court a lapsed hold is still sitting on
  // before this booking tries to claim a slot. A failure here must never
  // block booking creation — the sweep runs again on the next call either
  // way, and the unique index on booking_slots still stands as the real
  // guard against double-booking.
  try {
    await expireStaleBookingHolds();
  } catch (e) {
    console.error(
      "[bookings] expireStaleBookingHolds failed opportunistically",
      e,
    );
  }

  try {
    // Always run the waterfall — promo discount, then credits, then whatever
    // remains to the bank — inside the booking transaction; the balance it
    // reads is server-side, so the branch below keys on `booking.bankDue`,
    // never on anything the client sent.
    const booking = await createCustomerBooking(
      bookingInput,
      BigInt(session.customerId),
      {
        paymentMethod: "aba",
        ...(payWith ? { payWith } : {}),
      },
    );

    const bookings = booking.bookings.map((b) => ({
      id: b.id.toString(),
      no: b.no,
      courtCode: b.court.code,
    }));
    // Checkout-level figures: the sum over every court's booking, in cents.
    const sum = (pick: (b: (typeof booking.bookings)[number]) => unknown) =>
      Math.round(booking.bookings.reduce((n, b) => n + Number(pick(b)), 0) * 100) / 100;
    const total = sum((b) => b.total);
    const discount = sum((b) => b.discountTotal);

    // I5, generalised: a booking the waterfall fully covered from promo and
    // credits comes back with `bankDue === 0` (and already `confirmed`, no
    // hold taken — see holdForPayment in lib/core/bookings.ts). A zero-value
    // ABA checkout is never correct (PayWay rejects amount: "0.00"), so
    // `createBookingPayment` must never be reached for one: checking
    // `bankDue` here, not a client-requested method, is what keeps this in
    // sync with the routing decision the transaction already made.
    if (booking.bankDue > 0) {
      const payment = await createBookingPayment(
        booking.bookings,
        {
          paymentOption: paymentOption ?? "abapay_khqr",
          amount: booking.bankDue,
        },
        BigInt(session.customerId),
      );
      return NextResponse.json(
        {
          booking: { id: booking.id.toString(), no: booking.no },
          bookings,
          payment: {
            // The reference, the expiry, and — phones only — ABA's app link.
            //
            // `deeplink` (2026-11-10) is only present for
            // `abapay_khqr_deeplink`, the phone path: right after Pay the
            // Mini App opens the ABA app with it (`window.open`) together
            // with ABA's QR sheet (2026-11-12). Desktop asks for plain `abapay_khqr`,
            // gets null here, and opens ABA's popup by `tranId` as before.
            tranId: payment.tranId,
            expiresAt: payment.expiresAt.toISOString(),
            deeplink: payment.abapayDeeplink ?? null,
          },
          breakdown: {
            total,
            // What the promo actually took off, as the waterfall computed it
            // inside the transaction — not what the APPLY quote predicted.
            // The two are computed at different moments against a re-read
            // price, and only this one was charged, so this is the figure the
            // receipt screen is allowed to show.
            discount,
            creditApplied: booking.creditApplied,
            bankDue: booking.bankDue,
          },
        },
        { status: 201 },
      );
    }

    // Promo + credits covered it all, so the booking is already confirmed
    // and committed — send the Telegram confirmation now. (An ABA booking's
    // message is sent by settlePayment once the payment lands.) Never
    // throws, so the response is unaffected.
    for (const b of booking.bookings) await notifyBookingConfirmed(b.id);

    return NextResponse.json(
      {
        booking: { id: booking.id.toString(), no: booking.no },
        bookings,
        breakdown: {
          total,
          discount,
          creditApplied: booking.creditApplied,
          bankDue: 0,
        },
      },
      { status: 201 },
    );
  } catch (e) {
    // A 409 here is the slot being taken between the picker rendering and the
    // tap landing — the Mini App shows it inline on the booking screen (D2).
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    // Only reachable once the booking already exists and is holding its
    // court — createBookingPayment failing here does not roll that back;
    // the hold simply lapses on its own (expireStaleBookingHolds) if the
    // customer never completes payment.
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
