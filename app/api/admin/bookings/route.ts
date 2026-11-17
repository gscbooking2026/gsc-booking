import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  BookingError,
  WALKIN_CREDIT_METHOD_CODE,
  WALKIN_PAY_LATER_CODE,
  createWalkInBooking,
  listBookings,
  walkInBookingInputSchema,
} from "@/lib/core/bookings";
import { bookingListQuerySchema, listBookingsPage } from "@/lib/core/booking-list";
import { notifyBookingConfirmed } from "@/lib/core/booking-notice";
import { parseIdParam } from "@/lib/params";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;

  // Paged mode — the Bookings page (2026-10-13): `limit` and `offset`, plus
  // the filters and sort that have to run here for paging to mean anything.
  // Without `limit` this stays the unpaged list Live Courts asks for.
  if (params.has("limit")) {
    const parsed = bookingListQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid query" },
        { status: 400 },
      );
    }
    return NextResponse.json(await listBookingsPage(parsed.data));
  }

  const branchIdParam = params.get("branchId");
  const dateFromParam = params.get("dateFrom");
  const dateToParam = params.get("dateTo");

  let branchId: bigint | undefined;
  if (branchIdParam) {
    const parsed = parseIdParam(branchIdParam);
    if (parsed.error) return parsed.error;
    branchId = parsed.id;
  }

  const bookings = await listBookings({
    branchId,
    dateFrom: dateFromParam ? new Date(`${dateFromParam}T00:00:00.000Z`) : undefined,
    dateTo: dateToParam ? new Date(`${dateToParam}T23:59:59.999Z`) : undefined,
  });
  return NextResponse.json({ bookings });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const parsed = walkInBookingInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    // Choosing Credit at the counter is what opts this booking into spending
    // the customer's balance — the option is derived from the recorded method
    // rather than accepted as a separate flag, so the two can never disagree
    // about whether a booking marked `credits` actually debited any.
    const booking = await createWalkInBooking(parsed.data, BigInt(session.userId), {
      counterSplitWithCredit: parsed.data.paymentMethod === WALKIN_CREDIT_METHOD_CODE,
      // "Pay later" — alone, or as what's left after credit — saves the
      // booking pending until Mark as Paid (2026-09-25).
      payLater:
        parsed.data.paymentMethod === WALKIN_PAY_LATER_CODE ||
        parsed.data.remainderPaymentMethod === WALKIN_PAY_LATER_CODE,
    });
    // NEW BOOKING to the branch's Telegram group (2026-10-22), Pay later
    // included. Never throws, so the response is unaffected.
    await notifyBookingConfirmed(booking.id);
    return NextResponse.json({ booking }, { status: 201 });
  } catch (e) {
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
