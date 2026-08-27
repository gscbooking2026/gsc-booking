import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { BookingError, createWalkInBooking, listBookings, walkInBookingInputSchema } from "@/lib/core/bookings";
import { parseIdParam } from "@/lib/params";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;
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
    const booking = await createWalkInBooking(parsed.data, BigInt(session.userId));
    return NextResponse.json({ booking }, { status: 201 });
  } catch (e) {
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
