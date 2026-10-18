import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  BookingError,
  quoteWalkInBooking,
  walkInBookingInputSchema,
} from "@/lib/core/bookings";

/**
 * What the walk-in drawer's promo-code APPLY button calls — the staff-side
 * twin of POST /api/customer/coupons/apply.
 *
 * It takes the same body as POST /api/admin/bookings — the selection, not a
 * price — so a quote can't be talked into discounting a price the booking
 * never had. The customer comes from the body here rather than a session
 * because staff are quoting on someone else's behalf, which is also why this
 * needs the same `bookings.manage` permission as creating the booking: the
 * response reveals what a coupon is worth and what a named customer's credit
 * covers.
 *
 * A rejected code comes back as a 422 carrying the reason to show staff.
 * Nothing is written and no use is reserved: the coupon is validated again,
 * under a row lock, when the booking is created — that is the check that
 * actually decides.
 */
export async function POST(req: NextRequest) {
  const { error } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const parsed = walkInBookingInputSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }

  try {
    return NextResponse.json(await quoteWalkInBooking(parsed.data));
  } catch (e) {
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
