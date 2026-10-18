import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { BookingError, customerBookingInputSchema, quoteCustomerBooking } from "@/lib/core/bookings";

/**
 * What the Mini App's promo-code APPLY button calls. It takes the same body as
 * POST /api/customer/bookings — the selection, not a price — so the quote is
 * computed from the real rate card rather than from anything the client claims
 * the booking costs.
 *
 * A rejected code comes back as a 422 carrying the reason to show the customer.
 * Nothing is written and no use is reserved: the coupon is validated again when
 * the booking is created, which is the check that actually decides.
 */
export async function POST(req: NextRequest) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const parsed = customerBookingInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const quote = await quoteCustomerBooking(parsed.data, BigInt(session.customerId));
    return NextResponse.json(quote);
  } catch (e) {
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
