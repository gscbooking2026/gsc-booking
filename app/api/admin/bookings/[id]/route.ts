import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  BookingError,
  cancelBooking,
  getBooking,
  updateBooking,
  walkInBookingInputSchema,
} from "@/lib/core/bookings";
import { parseIdParam } from "@/lib/params";
import { z } from "zod";

/** PATCH carries one of two bodies: the cancel command, or a full replacement of
 *  the booking's details. The cancel shape is checked first — it's the narrower
 *  of the two and can't be mistaken for an edit. */
const cancelSchema = z.object({ status: z.literal("cancelled") });

export async function GET(_req: NextRequest, { params }: RouteContext<"/api/admin/bookings/[id]">) {
  const { error } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const booking = await getBooking(id);
  if (!booking) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ booking });
}

export async function PATCH(req: NextRequest, { params }: RouteContext<"/api/admin/bookings/[id]">) {
  const { error, session } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const body = await req.json().catch(() => null);

  try {
    if (cancelSchema.safeParse(body).success) {
      const { booking } = await cancelBooking(id, BigInt(session.userId));
      return NextResponse.json({ booking });
    }

    const parsed = walkInBookingInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }

    const booking = await updateBooking(id, parsed.data, BigInt(session.userId));
    return NextResponse.json({ booking });
  } catch (e) {
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
