import { NextRequest, NextResponse } from "next/server";
import { map, filter } from "lodash-es";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { prisma } from "@/lib/prisma";
import { getLiveCourtsSnapshot } from "@/lib/core/live-courts";
import { parseIdParam } from "@/lib/params";

/**
 * What's bookable on one date, for the Mini App's court/time picker.
 *
 * Reuses the admin Live Courts snapshot rather than re-deriving open hours: the
 * two screens are asking the same question of the same tables, and a second
 * copy of "is this hour open" is how the board and the booking form come to
 * disagree. The projection below is the difference — a customer gets hours and
 * prices, never who booked the ones that are taken.
 */
export async function GET(req: NextRequest) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const dateParam = req.nextUrl.searchParams.get("date");
  if (!dateParam || !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    return NextResponse.json({ error: "Pass a date as YYYY-MM-DD." }, { status: 400 });
  }
  const ids: Record<"branchId" | "courtTypeId" | "sportId", bigint | undefined> = {
    branchId: undefined,
    courtTypeId: undefined,
    sportId: undefined,
  };
  for (const key of ["branchId", "courtTypeId", "sportId"] as const) {
    const raw = req.nextUrl.searchParams.get(key);
    if (!raw) continue;
    const parsed = parseIdParam(raw);
    if (parsed.error) return NextResponse.json({ error: `Invalid ${key}` }, { status: 400 });
    ids[key] = parsed.id;
  }

  // Modify screen: the booking being changed doesn't block itself, so its
  // own hours show as free. Only the customer's own booking — anyone else's
  // id would reveal nothing but must not free anything either.
  let ownBookingId: string | null = null;
  const rawOwn = req.nextUrl.searchParams.get("ownBookingId");
  if (rawOwn) {
    const parsed = parseIdParam(rawOwn);
    if (parsed.error) return NextResponse.json({ error: "Invalid ownBookingId" }, { status: 400 });
    const own = await prisma.booking.findFirst({
      where: { id: parsed.id, customerId: BigInt(session.customerId) },
      select: { id: true },
    });
    if (!own) return NextResponse.json({ error: "Booking not found." }, { status: 404 });
    ownBookingId = own.id.toString();
  }

  const snapshot = await getLiveCourtsSnapshot(new Date(`${dateParam}T00:00:00.000Z`), ids);

  const courts = map(
    // A court under maintenance still appears on the staff board; there is
    // nothing a customer can do with it, so it doesn't appear here at all.
    filter(snapshot.courts, (court) => court.status === "active"),
    (court) => ({
      id: court.id,
      code: court.code,
      branch: court.branch,
      courtType: court.courtType,
      sport: court.sport,
      hours: map(court.hours, (hour) => ({
        hour: hour.hour,
        durationMinutes: hour.durationMinutes,
        fullCourtRate: hour.fullCourtRate,
        perPersonRate: hour.perPersonRate,
        available:
          (hour.booking == null || hour.booking.id === ownBookingId) && hour.block == null,
      })),
    }),
  );

  return NextResponse.json({ date: dateParam, courts, courtTypes: snapshot.filterOptions.courtTypes });
}
