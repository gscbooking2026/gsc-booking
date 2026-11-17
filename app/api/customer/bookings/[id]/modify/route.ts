import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { BookingError } from "@/lib/core/bookings";
import { modifyBookingInputSchema, modifyCustomerBooking } from "@/lib/core/booking-modify";
import { notifyBookingModified } from "@/lib/core/booking-notice";
import { PaymentError, expireStaleBookingHolds } from "@/lib/core/payments";
import { parseIdParam } from "@/lib/params";

/**
 * Changes a paid booking. Applied now (same price, cheaper, or paid by
 * credit): `{ status: "applied", ... }`. More to pay by KHQR: `{ status:
 * "pending", ..., payment }` — the change lands when the payment settles,
 * and settlePayment sends the notice then.
 */
export async function POST(
  req: NextRequest,
  { params }: RouteContext<"/api/customer/bookings/[id]/modify">,
) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = modifyBookingInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }

  // Frees any hold a lapsed pending change still sits on, as the create route does.
  try {
    await expireStaleBookingHolds();
  } catch (e) {
    console.error("[modify] expireStaleBookingHolds failed opportunistically", e);
  }

  try {
    const result = await modifyCustomerBooking(id, BigInt(session.customerId), parsed.data);

    if (result.status === "pending") {
      return NextResponse.json({
        status: "pending",
        bookingId: result.bookingId.toString(),
        due: result.due,
        payment: {
          tranId: result.payment.tranId,
          expiresAt: result.payment.expiresAt.toISOString(),
          // Phones only: ABA's app link, as in POST /api/customer/bookings.
          deeplink: result.payment.deeplink ?? null,
        },
      });
    }

    // Committed already; never throws.
    await notifyBookingModified(result.bookingId);
    return NextResponse.json({
      status: "applied",
      bookingId: result.bookingId.toString(),
      due: result.due,
      refunded: result.refunded,
    });
  } catch (e) {
    if (e instanceof BookingError || e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
