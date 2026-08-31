import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { BookingError, cancelCustomerBooking } from "@/lib/core/bookings";
import { parseIdParam } from "@/lib/params";

export async function POST(req: NextRequest, { params }: RouteContext<"/api/customer/bookings/[id]/cancel">) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  try {
    const booking = await cancelCustomerBooking(id, BigInt(session.customerId));
    return NextResponse.json({ booking: { id: booking.id.toString(), status: booking.status } });
  } catch (e) {
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
