import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { BookingError, cancelCustomerBooking } from "@/lib/core/bookings";
import { parseIdParam } from "@/lib/params";
import { cancelBodySchema } from "@/lib/cancel-reasons";

export async function POST(req: NextRequest, { params }: RouteContext<"/api/customer/bookings/[id]/cancel">) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  // The cancel sheet's step 2 needs a reason and a note, so the request
  // does too (cancelBodySchema).
  const parsed = cancelBodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      {
        // Customer-facing: the reason is checked first, then the note —
        // both are required (2026-10-05).
        error: parsed.error.issues.some((i) => i.path[0] === "reason")
          ? "Pick a reason for cancelling."
          : "Tell us why you're cancelling.",
      },
      { status: 400 },
    );
  }

  try {
    const { booking, refunded, creditBalance } = await cancelCustomerBooking(
      id,
      BigInt(session.customerId),
      parsed.data,
    );
    // The refunded figure comes back so the Mini App can name the amount in
    // its confirmation instead of assuming the booking total was returned —
    // a booking that never debited credit refunds nothing (see
    // refundAmountForCancellation).
    return NextResponse.json({
      booking: { id: booking.id.toString(), status: booking.status },
      refund: { amount: refunded, creditBalance },
    });
  } catch (e) {
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
