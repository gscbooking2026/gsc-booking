import { isEqual } from "lodash-es";
import { halfHoursFromStart, hhmmToMinutes } from "@/lib/time";
import type { TextKey } from "../_i18n/types";
import type { AvailableCourt, BookingAddOnLine, CustomerBooking, ModifyBlock } from "./types";
import { freeStartMarks } from "../book/multi-court";

/** Pure pieces of the Mini App's Modify booking screen (v2, 2026-11-12). */

/** How far ahead a change's new start must be — none since 2026-11-16: as
 *  on a new booking, any time that hasn't passed (lib/core/booking-modify.ts). */
export const MODIFY_MIN_LEAD_MINUTES = 0;

export type ModifySelection = {
  courtTypeId: string;
  date: string;
  /** Null once a pick (another court type) clears it. */
  startTime: string | null;
  duration: number;
  courtId: string | null;
};

/** The booking's session as the screen knows it. */
export type CurrentSession = {
  courtTypeId: string;
  date: string;
  hours: string[];
  courtId: string;
};

/** The server's quote (POST …/modify/quote) — the only money the screen shows. */
export type ModifyQuote = {
  subTotal: number;
  discount: number;
  newTotal: number;
  oldTotal: number;
  /** newTotal − oldTotal: > 0 the customer pays, < 0 back to credit. */
  due: number;
  promoCode: string | null;
  creditBalance: number;
  creditCovers: boolean;
  changesLeft: number;
  /** The add-ons as the new version carries them: per-hour lines re-priced
   *  for the new length (2026-11-18). */
  addOns: BookingAddOnLine[];
};

/** The booking's current session, as the pickers' starting selection. */
export function initialModifySelection(current: CurrentSession): ModifySelection {
  const hours = [...current.hours].sort();
  return {
    courtTypeId: current.courtTypeId,
    date: current.date,
    startTime: hours[0],
    duration: hours.length * 30,
    courtId: current.courtId,
  };
}

/** Whether the picks are exactly the booking as it stands — nothing to change. */
export function isSameSession(
  current: CurrentSession,
  selection: Pick<ModifySelection, "date" | "courtId" | "startTime" | "duration">,
): boolean {
  if (selection.startTime === null || selection.courtId === null) return false;
  return (
    current.date === selection.date &&
    current.courtId === selection.courtId &&
    isEqual(
      [...current.hours].sort(),
      halfHoursFromStart(selection.startTime, selection.duration),
    )
  );
}

/** The date strip: a week from today, stretched to reach the booking's own
 *  date so the current session is always on it. */
export function modifyDays(today: string, bookingDate: string): string[] {
  const start = new Date(`${today}T00:00:00.000Z`);
  const until = Math.round(
    (new Date(`${bookingDate}T00:00:00.000Z`).getTime() - start.getTime()) /
      86_400_000,
  );
  const count = Math.max(7, until + 1);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(start);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}

/**
 * The availability with the booking's own hours shown as free: the booking
 * being changed doesn't block itself (5–6 → 5–7 on the same court). The
 * server prices and writes the change the same way (its slot check skips
 * the booking's own rows).
 */
export function withOwnSlotsFree(
  courts: AvailableCourt[],
  current: Pick<CurrentSession, "courtId" | "date" | "hours">,
  date: string,
): AvailableCourt[] {
  if (date !== current.date) return courts;
  const own = new Set(current.hours);
  return courts.map((court) =>
    court.id !== current.courtId
      ? court
      : {
          ...court,
          hours: court.hours.map((h) =>
            own.has(h.hour) ? { ...h, available: true } : h,
          ),
        },
  );
}

/**
 * Whether a start mark is too soon for a change (< now + MODIFY_MIN_LEAD_MINUTES,
 * i.e. already passed). `date` and
 * `today` are "YYYY-MM-DD", `nowMinutes` the viewer's clock in minutes since
 * midnight — the same local-time basis the booking wizard greys out past
 * hours with. Crosses midnight.
 */
export function startsTooSoon(
  date: string,
  mark: string,
  today: string,
  nowMinutes: number,
): boolean {
  const dayDiff = Math.round(
    (new Date(`${date}T00:00:00.000Z`).getTime() -
      new Date(`${today}T00:00:00.000Z`).getTime()) /
      86_400_000,
  );
  return (
    dayDiff * 1440 + hhmmToMinutes(mark) < nowMinutes + MODIFY_MIN_LEAD_MINUTES
  );
}

/**
 * The starts the Modify time step offers (2026-12-05): where the picked court
 * is free for the whole session, counting the booking's own hours as free
 * (`withOwnSlotsFree`), less any start that has already passed
 * (`startsTooSoon`). Empty until a court is picked.
 */
export function modifyFreeStarts(
  court: AvailableCourt | null,
  current: Pick<CurrentSession, "courtId" | "date" | "hours">,
  date: string,
  durationMinutes: number,
  today: string,
  nowMinutes: number,
): Set<string> {
  if (!court) return new Set();
  const free = freeStartMarks(
    withOwnSlotsFree([court], current, date),
    durationMinutes,
  );
  return new Set(
    [...free].filter((mark) => !startsTooSoon(date, mark, today, nowMinutes)),
  );
}

/** The start to keep after the date, court or duration changes: the same
 *  one while it is still free, otherwise none. */
export function keepModifyStart(
  startTime: string | null,
  freeStarts: Set<string>,
): string | null {
  return startTime && freeStarts.has(startTime) ? startTime : null;
}

/** The bold last row of the summary and the button under it. */
export type ModifyOutcome =
  | { kind: "pay"; amount: number }
  | { kind: "refund"; amount: number }
  | { kind: "none" };

export function modifyOutcome(due: number): ModifyOutcome {
  if (due > 0) return { kind: "pay", amount: due };
  if (due < 0) return { kind: "refund", amount: Math.round(-due * 100) / 100 };
  return { kind: "none" };
}

const BLOCK_LINES: Partial<Record<ModifyBlock, TextKey>> = {
  too_late: "modify.blocked.tooLate",
  // Back 2026-11-17: Modify shows greyed out and says this on tap.
  limit_reached: "modify.blocked.limitReached",
  change_in_progress: "modify.blocked.inProgress",
};

/**
 * What a My Bookings card shows about changing this booking: the Modify
 * button (with the changes left), one grey line saying why not, or nothing.
 * Not a paid Mini App booking → nothing at all. A session that already
 * started is past changing and says nothing either — "Changes close 2 hours
 * before the session" under last month's game would only be noise.
 */
export function modifyAction(
  booking: Pick<CustomerBooking, "modifyBlock" | "changesLeft" | "startsAt">,
  now: number,
):
  | { kind: "button"; changesLeft: number }
  | { kind: "line"; key: TextKey }
  | null {
  // A session that already started says nothing, whatever the block — the
  // Past tab is no place for "Already changed 2 times".
  if (booking.startsAt && new Date(booking.startsAt).getTime() <= now) {
    return null;
  }
  const block = booking.modifyBlock;
  if (block === null) return { kind: "button", changesLeft: booking.changesLeft };
  const key = BLOCK_LINES[block];
  return key ? { kind: "line", key } : null;
}

/** The server's refusal of a Credit pick the balance can't cover
 *  (booking-modify.ts: 422 "Not enough credits balance") — shown under the
 *  Credit row, as on a new booking, not as a banner. */
export function isCreditShortError(e: unknown): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { status?: unknown }).status === 422 &&
    /credits balance/i.test(String((e as { message?: unknown }).message ?? ""))
  );
}

/** A refusal that may mean the booking was replaced or changed meanwhile —
 *  worth asking `…/[id]/active` where it went. */
export function mayBeReplacedError(e: unknown): boolean {
  const status =
    typeof e === "object" && e !== null
      ? (e as { status?: unknown }).status
      : undefined;
  return status === 404 || status === 409;
}
