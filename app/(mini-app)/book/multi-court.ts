/**
 * Pure helpers for the multi-court booking wizard (2026-12-04): courts and
 * duration are picked first, then a start time that is free on every picked
 * court. All of it works from `/api/customer/availability`, whose cells are
 * 30 minutes long and whose `fullCourtRate` is the price of one cell (half the
 * hourly rate, see lib/core/live-courts.ts).
 */

import { halfHoursFromStart } from "@/lib/time";
import type { AvailableCourt } from "../_lib/types";

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The half-hour starts where every block of a `durationMinutes` session is
 *  `available` on every one of `courts`. Empty with no courts. */
export function freeStartMarks(
  courts: AvailableCourt[],
  durationMinutes: number,
): Set<string> {
  const marks = new Set<string>();
  if (courts.length === 0) return marks;
  const starts = new Set(courts.flatMap((c) => c.hours.map((h) => h.hour)));
  for (const start of starts) {
    const blocks = halfHoursFromStart(start, durationMinutes);
    const free = courts.every((court) =>
      blocks.every(
        (mark) => court.hours.find((h) => h.hour === mark)?.available,
      ),
    );
    if (free) marks.add(start);
  }
  return marks;
}

/** The lowest full-court rate across `courts`, per hour — null when no cell
 *  has one. */
export function lowestHourlyRate(courts: AvailableCourt[]): number | null {
  let lowest: number | null = null;
  for (const court of courts) {
    for (const h of court.hours) {
      if (h.fullCourtRate == null) continue;
      const hourly = Number(h.fullCourtRate) * (60 / h.durationMinutes);
      if (lowest == null || hourly < lowest) lowest = hourly;
    }
  }
  return lowest == null ? null : round2(lowest);
}

/** Step 1's "From" price: the lowest hourly rate × hours × courts. Null when
 *  there are no courts (or none is priced). */
export function fromPrice(
  courts: AvailableCourt[],
  durationMinutes: number,
  courtCount: number,
): number | null {
  const rate = lowestHourlyRate(courts);
  if (rate == null) return null;
  return round2(rate * (durationMinutes / 60) * courtCount);
}

/** What one court costs for the session: the sum of its cells' full-court
 *  rates from `start` for `durationMinutes`. */
export function courtSessionTotal(
  court: AvailableCourt,
  start: string,
  durationMinutes: number,
): number {
  return round2(
    halfHoursFromStart(start, durationMinutes).reduce(
      (sum, mark) =>
        sum +
        Number(court.hours.find((h) => h.hour === mark)?.fullCourtRate ?? 0),
      0,
    ),
  );
}

/** The picked ids whose court is still in `courts`, in court order — a court
 *  gone from the list since it was picked (under maintenance) is dropped. */
export function pickedCourtIds(
  courts: AvailableCourt[],
  courtIds: string[],
): string[] {
  return courts.filter((c) => courtIds.includes(c.id)).map((c) => c.id);
}
