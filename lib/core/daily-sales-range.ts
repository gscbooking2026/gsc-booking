import { hhmmTo12Hour, venueWallClockToInstant } from "@/lib/time";

/*
 * Daily Sales date + time range (2026-12-02): From / To, each a venue date and
 * time. Shared by the page and the API so both apply the same rules. No
 * Prisma here — the client imports it.
 */

export type ReportRange = { fromDate: string; fromTime: string; toDate: string; toTime: string };

/** The instants the report covers: `to` is exclusive and one minute past the
 *  To time, so "11:59 PM" keeps a booking made at 11:59:40 PM. */
export function reportWindow(r: ReportRange): { from: Date; to: Date } {
  return {
    from: venueWallClockToInstant(r.fromDate, r.fromTime),
    to: new Date(venueWallClockToInstant(r.toDate, r.toTime).getTime() + 60_000),
  };
}

/** Why the range can't be reported, or null when it can. */
export function reportRangeError(r: ReportRange): string | null {
  const { from, to } = reportWindow(r);
  // No longest range (31-day cap removed at the user's ask, 2026-12-02).
  if (to.getTime() <= from.getTime()) return "To must be after From.";
  return null;
}

/** "2026-12-02 12:00 AM" — as the receipt prints it. */
export function reportStamp(dateISO: string, hhmm: string): string {
  return `${dateISO} ${hhmmTo12Hour(hhmm).padStart(8, "0")}`;
}
