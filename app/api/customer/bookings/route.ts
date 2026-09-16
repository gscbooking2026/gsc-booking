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
  listCustomerBookings,
} from "@/lib/core/bookings";
import {
  PaymentError,
  createBookingPayment,
  expireStaleBookingHolds,
} from "@/lib/core/payments";
import { dateToHHMM } from "@/lib/time";

// Payment method — and, when it's "aba", the PayWay checkout variant — are
// server-validated here like every other field; never an amount, which is
// always derived from the booking that was just priced, never the client.
const createBookingSchema = customerBookingInputSchema.extend({
  paymentMethod: z.enum(["credits", "aba"]).default("credits"),
  paymentOption: z.enum(["abapay_khqr", "abapay_khqr_deeplink"]).optional(),
});

export async function GET() {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const bookings = await listCustomerBookings(BigInt(session.customerId));

  const now = Date.now();

  return NextResponse.json({
    bookings: map(bookings, (booking) => {
      const startsAt = booking.bookingSlots[0]
        ? bookingSlotStartsAt(booking.bookingSlots[0].slotDate, booking.bookingSlots[0].hour)
        : null;
      // Same rule cancelCustomerBooking enforces — computed here too so the
      // list view can grey out Modify/Cancel before a customer taps and gets
      // refused, rather than only finding out from the error.
      const locked = startsAt
        ? startsAt.getTime() - now < CUSTOMER_CANCELLATION_WINDOW_HOURS * 60 * 60 * 1000
        : false;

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
      };
    }),
  });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const parsed = createBookingSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const { paymentMethod, paymentOption, ...bookingInput } = parsed.data;

  if (paymentMethod === "aba" && !paymentOption) {
    return NextResponse.json({ error: "paymentOption is required for ABA payment" }, { status: 400 });
  }

  // Opportunistic: frees up any court a lapsed hold is still sitting on
  // before this booking tries to claim a slot. A failure here must never
  // block booking creation — the sweep runs again on the next call either
  // way, and the unique index on booking_slots still stands as the real
  // guard against double-booking.
  try {
    await expireStaleBookingHolds();
  } catch (e) {
    console.error("[bookings] expireStaleBookingHolds failed opportunistically", e);
  }

  try {
    const booking = await createCustomerBooking(bookingInput, BigInt(session.customerId), {
      paymentMethod,
    });

    // I5: a booking whose payable total was $0 (a coupon covering the whole
    // cost) is always routed to the credits path by createCustomerBooking
    // regardless of `paymentMethod` — it comes back already `confirmed`, not
    // `pending`. A zero-value ABA checkout is never correct (PayWay rejects
    // amount: "0.00"), so `createBookingPayment` must never be reached for
    // one: checking the booking's actual status here, not the
    // client-requested `paymentMethod`, is what keeps this in sync with that
    // routing decision regardless of how it's implemented.
    if (paymentMethod === "aba" && booking.status === "pending") {
      const payment = await createBookingPayment(
        booking,
        { paymentOption: paymentOption! },
        BigInt(session.customerId),
      );
      return NextResponse.json(
        {
          booking: { id: booking.id.toString(), no: booking.no },
          payment: {
            tranId: payment.tranId,
            // `qrString`, not `checkoutQrUrl`: PayWay's checkout_qr_url is a
            // text/html checkout PAGE, not an image, so an <img> pointed at it
            // renders nothing. qr_string is the raw KHQR payload the Mini App
            // draws itself (qrcode.react), which is also what makes the QR
            // available on every platform rather than only where ABA happens
            // to host one.
            // ABA's hosted checkout PAGE, sent as a URL to embed — never as
            // an image source (`checkout_qr_url` answers text/html, so an
            // <img> pointed at it renders nothing). The Mini App's Processing
            // step is this page, in a bare full-page iframe, so ABA owns the
            // QR and the app hand-off inside a context where both work.
            //
            // `qrString` is deliberately NOT sent: nothing draws a QR of our
            // own on the booking path any more.
            checkoutUrl: payment.checkoutQrUrl,
            expiresAt: payment.expiresAt.toISOString(),
          },
        },
        { status: 201 },
      );
    }

    return NextResponse.json({ booking: { id: booking.id.toString(), no: booking.no } }, { status: 201 });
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
