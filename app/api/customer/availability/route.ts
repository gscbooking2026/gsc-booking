import { NextRequest, NextResponse } from "next/server";
import { map, filter, sortBy, uniqBy } from "lodash-es";
import { requireCustomer } from "@/lib/auth/customer-auth";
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
  const { error } = await requireCustomer();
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
        available: hour.booking == null && hour.block == null,
      })),
    }),
  );

  // Taken from the courts above, not the snapshot's filterOptions: those span
  // every branch (the admin board's filter bar), so a type with no court at
  // this branch showed up as a tab with nothing to book.
  const courtTypes = sortBy(
    uniqBy(
      map(courts, (court) => court.courtType),
      "id",
    ),
    "name",
  );

  return NextResponse.json({ date: dateParam, courts, courtTypes });
}
