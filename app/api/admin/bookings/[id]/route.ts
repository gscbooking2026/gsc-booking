import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { BookingError, cancelBooking, getBooking } from "@/lib/core/bookings";
import { parseIdParam } from "@/lib/params";
import { z } from "zod";

const patchSchema = z.object({ status: z.literal("cancelled") });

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

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Only cancellation is supported here." }, { status: 400 });
  }

  try {
    const booking = await cancelBooking(id, BigInt(session.userId));
    return NextResponse.json({ booking });
  } catch (e) {
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
