import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { BookingError } from "@/lib/core/bookings";
import {
  modifyBookingInputSchema,
  quoteBookingModification,
} from "@/lib/core/booking-modify";
import { expireStaleBookingHolds } from "@/lib/core/payments";
import { parseIdParam } from "@/lib/params";

/** Read-only price of changing a paid booking: what the change costs or refunds. */
export async function POST(
  req: NextRequest,
  { params }: RouteContext<"/api/customer/bookings/[id]/modify/quote">,
) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = modifyBookingInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }

  // A lapsed pending change would otherwise still read as "being paid".
  try {
    await expireStaleBookingHolds();
  } catch (e) {
    console.error("[modify/quote] expireStaleBookingHolds failed opportunistically", e);
  }

  try {
    const quote = await quoteBookingModification(id, BigInt(session.customerId), parsed.data);
    return NextResponse.json(quote);
  } catch (e) {
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
