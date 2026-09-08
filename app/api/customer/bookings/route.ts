import { NextRequest, NextResponse } from "next/server";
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
import { dateToHHMM } from "@/lib/time";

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

  const parsed = customerBookingInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const booking = await createCustomerBooking(parsed.data, BigInt(session.customerId));
    return NextResponse.json({ booking: { id: booking.id.toString(), no: booking.no } }, { status: 201 });
  } catch (e) {
    // A 409 here is the slot being taken between the picker rendering and the
    // tap landing — the Mini App shows it inline on the booking screen (D2).
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
