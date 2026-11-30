/** The venue's timezone offset in minutes. Cambodia is a single zone
 *  (Asia/Phnom_Penh, UTC+7) and has never observed DST, so a fixed offset says
 *  the same thing an IANA lookup would — see docs/ARCHITECTURE.md. */
export const VENUE_UTC_OFFSET_MINUTES = 7 * 60;

/**
 * A venue-local wall clock ("2026-09-14" + "17:00") as the instant it actually
 * names — 2026-09-14T10:00:00.000Z, not …T17:00:00.000Z.
 *
 * `booking_slots.slot_date` (a @db.Date) and `.hour` (a @db.Time) hold the wall
 * clock the customer booked, with no zone attached. Labelling that pair `Z`
 * puts every booking 7 hours later than it really is, which is long enough for
 * a finished session to keep counting as upcoming; anything comparing a slot
 * against `Date.now()` has to come through here.
 */
export function venueWallClockToInstant(dateISO: string, hhmm: string): Date {
  return new Date(
    new Date(`${dateISO}T${hhmm}:00.000Z`).getTime() -
      VENUE_UTC_OFFSET_MINUTES * 60_000,
  );
}

/** Today's date at the venue, as `YYYY-MM-DD` — UTC's date is a day behind
 *  between midnight and 07:00 in Phnom Penh. */
export function venueTodayISO(now: Date = new Date()): string {
  return new Date(now.getTime() + VENUE_UTC_OFFSET_MINUTES * 60_000)
    .toISOString()
    .slice(0, 10);
}

/** The venue's date and time at an instant, to the minute: `YYYY-MM-DDTHH:MM`.
 *  The opposite of `venueWallClockToInstant`. Sorts as text. */
export function venueMinuteISO(at: Date = new Date()): string {
  return new Date(at.getTime() + VENUE_UTC_OFFSET_MINUTES * 60_000)
    .toISOString()
    .slice(0, 16);
}

/** Converts an "HH:MM" input value to a Date Prisma can write to a @db.Time column. */
export function hhmmToDate(hhmm: string): Date {
  return new Date(`1970-01-01T${hhmm}:00.000Z`);
}

/** Converts a @db.Time column's value (or ISO string) back to "HH:MM" for a time input. */
export function dateToHHMM(value: Date | string): string {
  const iso = typeof value === "string" ? value : value.toISOString();
  return iso.slice(11, 16);
}

/** Converts "18:00" to "6:00 PM" for display. */
export function hhmmTo12Hour(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const meridiem = h < 12 ? "AM" : "PM";
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display}:${m.toString().padStart(2, "0")} ${meridiem}`;
}

/** "HH:MM" → minutes since midnight. */
export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Minutes since midnight → "HH:MM". Wraps past 24:00 rather than throwing, since
 *  callers use this to compute a session's end time before checking it's in range. */
export function minutesToHHMM(minutes: number): string {
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
}

/** The clock hour a half-hour mark belongs to — "18:30" → "18:00" — used to look up
 *  the hourly `CourtSlot` a half-hour reservation is priced/opened against. */
export function floorToHour(hhmm: string): string {
  return `${hhmm.slice(0, 2)}:00`;
}

/** "90" → "1h 30m", "30" → "30m", "120" → "2h". Never shows "0m" alongside hours. */
export function formatDurationMinutes(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/** The session lengths a booking can be made for, customer-facing and walk-in
 *  alike: the bounds of the Mini App's −/+ stepper and the admin drawer's
 *  Duration buttons. 1h to 8h in half hours (2026-10-21; was up to 3h). */
export const SESSION_DURATIONS_MINUTES = [
  60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360, 390, 420, 450, 480,
] as const;
export type SessionDurationMinutes = (typeof SESSION_DURATIONS_MINUTES)[number];

/** Expands a start time + duration into the half-hour marks it occupies — e.g.
 *  ("18:30", 90) → ["18:30", "19:00", "19:30"]. This is how a chosen session becomes
 *  the `hours` array both booking surfaces submit; each mark is one `BookingSlot` row. */
export function halfHoursFromStart(
  startTime: string,
  durationMinutes: number,
): string[] {
  const start = hhmmToMinutes(startTime);
  const count = durationMinutes / 30;
  return Array.from({ length: count }, (_, i) => minutesToHHMM(start + i * 30));
}

/** Collapses a booking's half-hour marks into readable range(s) — contiguous marks
 *  merge into "6:00 PM – 7:30 PM" instead of listing every half-hour individually,
 *  which reads as broken once a session runs longer than an hour. A gap (a booking
 *  holding two separate stretches of time) starts a new comma-separated range. */
export function formatHourRanges(hours: string[]): string {
  const sorted = [...hours].sort();
  const ranges: { startMin: number; endMin: number }[] = [];
  for (const hour of sorted) {
    const startMin = hhmmToMinutes(hour);
    const endMin = startMin + 30;
    const last = ranges[ranges.length - 1];
    if (last && last.endMin === startMin) {
      last.endMin = endMin;
    } else {
      ranges.push({ startMin, endMin });
    }
  }
  return ranges
    .map(
      (r) =>
        `${hhmmTo12Hour(minutesToHHMM(r.startMin))} – ${hhmmTo12Hour(minutesToHHMM(r.endMin))}`,
    )
    .join(", ");
}

/** Formats a timestamp for a "Created At" / "Updated At" table column. */
export function dateToShortDate(value: Date | string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
