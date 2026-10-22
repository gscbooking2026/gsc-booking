import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { filter, flatMap, groupBy, map, uniq } from "lodash-es";
import { requireCustomer } from "@/lib/auth/customer-auth";
import {
  BookingError,
  CARRIED_METHOD_CODE,
  CUSTOMER_CANCELLATION_WINDOW_HOURS,
  bookingSlotStartsAt,
  createCustomerBooking,
  customerBookingInputSchema,
  listCustomerBookings,
  listCustomerBookingsInScope,
} from "@/lib/core/bookings";
import {
  CREDITED_ACTION_BALANCE_SPENT,
  CREDITED_ACTION_HOLD_EXPIRED,
  CREDITED_ACTION_MODIFICATION,
  PaymentError,
  createBookingPayment,
  expireStaleBookingHolds,
} from "@/lib/core/payments";
import { notifyBookingConfirmed } from "@/lib/core/booking-notice";
import { chainLinks } from "@/lib/core/booking-chain";
import { modificationEligibility } from "@/lib/core/booking-modifications";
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

/** Payment method codes that paid for a booking — the active allocations
 *  when the payment was split, else the booking's own method. Empty for a
 *  booking with nothing recorded (e.g. an older walk-in). */
function paidWithCodes(booking: {
  paymentMethod: { code: string } | null;
  paymentAllocations: { paymentMethod: { code: string } }[];
}): string[] {
  const codes = booking.paymentAllocations.length
    ? map(booking.paymentAllocations, (a) => a.paymentMethod.code)
    : booking.paymentMethod
      ? [booking.paymentMethod.code]
      : [];
  // "carried" is bookkeeping for money moved from the replaced booking, not
  // a method the customer paid with.
  return uniq(codes.filter((c) => c !== CARRIED_METHOD_CODE));
}

/** Ledger rows for a bank payment that went to credit INSTEAD of the
 *  booking — money the booking never received, so not "credit spent" on it. */
const CREDITED_INSTEAD_ACTIONS = new Set([
  CREDITED_ACTION_HOLD_EXPIRED,
  CREDITED_ACTION_BALANCE_SPENT,
  CREDITED_ACTION_MODIFICATION,
]);

/** Credit the booking cost the customer, net: its debits (payment, credit
 *  portion of a split, paid changes) less refunds from cheaper changes. Read
 *  off the ledger rather than the split allocations, which exist only for a
 *  split and don't cover changes. The rest of `total` is what the bank took,
 *  so the two always sum to the total the admin shows. */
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

/** One booking as the Mini App's list, card and ticket read it. `chain` is
 *  the booking with the ones it replaced, oldest first (2026-10-16) — the
 *  ticket reads as one booking, so its money is the whole chain's. */
function toCustomerBooking(
  booking: CustomerBookingRow,
  now: number,
  chain: CustomerBookingRow[] = [booking],
) {
  const startsAt = booking.bookingSlots[0]
    ? bookingSlotStartsAt(
        booking.bookingSlots[0].slotDate,
        booking.bookingSlots[0].hour,
      )
    : null;
  // Same rule cancelCustomerBooking enforces — computed here too so the
  // list view can grey out Modify/Cancel before a customer taps and gets
  // refused, rather than only finding out from the error.
  const locked = startsAt
    ? startsAt.getTime() - now <
      CUSTOMER_CANCELLATION_WINDOW_HOURS * 60 * 60 * 1000
    : false;
  // Whether "Modify (n/2)" is live, and the words shown when it isn't —
  // the same rules requestModification enforces.
  const eligibility = modificationEligibility(booking, new Date(now));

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
    modificationCount: booking.modificationCount,
    canModify: eligibility.ok,
    modifyReason: eligibility.ok ? null : eligibility.reason,
    sport: booking.court.sports[0]?.sport.name ?? null,
    subTotal: Number(booking.subTotal),
    discount: Number(booking.discountTotal),
    promoCode: booking.coupon?.redeemCode ?? null,
    // Every method that paid a part, so a split reads "Credits + ABA"
    // without summing allocations (a modify can add more of them).
    paidWith: uniq(flatMap(chain, paidWithCodes)),
    creditApplied: creditSpent({
      total: booking.total,
      creditHistoryLogs: flatMap(chain, (c) => c.creditHistoryLogs),
    }),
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

  const now = Date.now();
  const customerId = BigInt(session.customerId);

  // `?scope=upcoming` (every upcoming booking) or `?scope=past&offset&limit`
  // (one page): My Bookings' two tabs. Without `scope`, the full list —
  // Home, the ticket and the modify flow still read that.
  const params = req.nextUrl.searchParams;
  if (params.has("scope")) {
    const parsed = scopeQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid query" }, { status: 400 });
    }
    const { scope, offset, limit } = parsed.data;
    // Paid bookings only, so a replaced (cancelled) row is never listed.
    const { bookings, total, chains } = await listCustomerBookingsInScope(
      customerId,
      scope,
      scope === "past" ? { skip: offset, take: limit } : undefined,
    );
    return NextResponse.json({
      bookings: map(bookings, (booking) =>
        toCustomerBooking(booking, now, chains[booking.id.toString()]),
      ),
      total,
    });
  }

  const bookings = await listCustomerBookings(customerId);

  // A change replaces the booking (2026-10-16): only the current booking of
  // each chain is listed; a replaced id maps to it so links to it still open.
  const { currentOf, isReplaced } = chainLinks(bookings);
  const chains = groupBy(bookings, (b) => currentOf(b.id.toString()));
  const replaced = Object.fromEntries(
    map(
      filter(bookings, (b) => isReplaced(b.id.toString())),
      (b) => [b.id.toString(), currentOf(b.id.toString())],
    ),
  );

  return NextResponse.json({
    bookings: map(
      filter(bookings, (b) => !isReplaced(b.id.toString())),
      // The chain oldest first (the list is newest first).
      (booking) =>
        toCustomerBooking(booking, now, [
          ...(chains[booking.id.toString()] ?? [booking]),
        ].reverse()),
    ),
    replaced,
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

    // I5, generalised: a booking the waterfall fully covered from promo and
    // credits comes back with `bankDue === 0` (and already `confirmed`, no
    // hold taken — see holdForPayment in lib/core/bookings.ts). A zero-value
    // ABA checkout is never correct (PayWay rejects amount: "0.00"), so
    // `createBookingPayment` must never be reached for one: checking
    // `bankDue` here, not a client-requested method, is what keeps this in
    // sync with the routing decision the transaction already made.
    if (booking.bankDue > 0) {
      const payment = await createBookingPayment(
        booking,
        {
          paymentOption: paymentOption ?? "abapay_khqr",
          amount: booking.bankDue,
        },
        BigInt(session.customerId),
      );
      return NextResponse.json(
        {
          booking: { id: booking.id.toString(), no: booking.no },
          payment: {
            // The reference and the expiry, and nothing else.
            //
            // None of ABA's three hand-off values (`checkout_qr_url`,
            // `qr_string`, `abapay_deeplink`) belongs in this response: every
            // one of them is unusable in the place it would arrive. Telegram's
            // WebView drops a custom scheme however it is fired, and an
            // embedded checkout cannot raise the OS prompt from a cross-origin
            // subframe either. The Mini App instead leaves the WebView —
            // `openLink` to /pay/open?tranId — and that route looks the
            // checkout URL up on the Payment row, which is why `tranId` alone
            // is all the client needs to carry.
            tranId: payment.tranId,
            expiresAt: payment.expiresAt.toISOString(),
          },
          breakdown: {
            total: Number(booking.total),
            // What the promo actually took off, as the waterfall computed it
            // inside the transaction — not what the APPLY quote predicted.
            // The two are computed at different moments against a re-read
            // price, and only this one was charged, so this is the figure the
            // receipt screen is allowed to show.
            discount: Number(booking.discountTotal),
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
    await notifyBookingConfirmed(booking.id);

    return NextResponse.json(
      {
        booking: { id: booking.id.toString(), no: booking.no },
        breakdown: {
          total: Number(booking.total),
          discount: Number(booking.discountTotal),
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
