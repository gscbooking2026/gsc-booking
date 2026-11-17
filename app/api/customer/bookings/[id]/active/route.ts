import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { resolveActiveBookingId } from "@/lib/core/booking-versions";
import { parseIdParam } from "@/lib/params";

/** An old booking id (e.g. from a link or notice sent before a change) →
 *  the id of the booking's current version. */
export async function GET(
  _req: NextRequest,
  { params }: RouteContext<"/api/customer/bookings/[id]/active">,
) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const activeId = await resolveActiveBookingId(id, BigInt(session.customerId));
  if (activeId === null) {
    return NextResponse.json({ error: "Booking not found." }, { status: 404 });
  }
  return NextResponse.json({ id: activeId.toString() });
}
