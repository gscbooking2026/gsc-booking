/**
 * Date-range filter logic for the admin lists (2026-10-13, first used for the
 * Bookings "Created" filter). Dates are `YYYY-MM-DD` venue days, "" when an
 * end is unset — the same strings the API takes.
 *
 * Pure, so it can be unit-tested and used in the browser.
 */

export type DateRangeValue = { from: string; to: string };

export const EMPTY_DATE_RANGE: DateRangeValue = { from: "", to: "" };

export const DATE_RANGE_PRESETS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "last7", label: "Last 7 days" },
  { key: "last30", label: "Last 30 days" },
  { key: "thisMonth", label: "This month" },
  { key: "lastMonth", label: "Last month" },
] as const;

export type DateRangePresetKey = (typeof DATE_RANGE_PRESETS)[number]["key"];

/** `YYYY-MM-DD` plus `days` (negative goes back). */
export function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function monthStartISO(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

/** The range a preset means, counted back from `todayISO`. "Last 7 days"
 *  includes today, so it is today and the six days before. */
export function presetRange(key: DateRangePresetKey, todayISO: string): DateRangeValue {
  switch (key) {
    case "today":
      return { from: todayISO, to: todayISO };
    case "yesterday": {
      const y = addDaysISO(todayISO, -1);
      return { from: y, to: y };
    }
    case "last7":
      return { from: addDaysISO(todayISO, -6), to: todayISO };
    case "last30":
      return { from: addDaysISO(todayISO, -29), to: todayISO };
    case "thisMonth":
      return { from: monthStartISO(todayISO), to: todayISO };
    case "lastMonth": {
      const thisStart = monthStartISO(todayISO);
      const lastEnd = addDaysISO(thisStart, -1);
      return { from: monthStartISO(lastEnd), to: lastEnd };
    }
  }
}

/** Which preset this range is, if any — the trigger shows its name. */
export function matchingPreset(
  value: DateRangeValue,
  todayISO: string,
): DateRangePresetKey | null {
  if (!value.from || !value.to) return null;
  const hit = DATE_RANGE_PRESETS.find((p) => {
    const r = presetRange(p.key, todayISO);
    return r.from === value.from && r.to === value.to;
  });
  return hit?.key ?? null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parts(iso: string) {
  return {
    y: Number(iso.slice(0, 4)),
    m: MONTHS[Number(iso.slice(5, 7)) - 1],
    d: Number(iso.slice(8, 10)),
  };
}

/**
 * Short, unambiguous range text, dropping what both ends share:
 * "Oct 13, 2026" · "Oct 1 – 13, 2026" · "Sep 28 – Oct 13, 2026" ·
 * "Dec 28, 2025 – Jan 3, 2026".
 */
export function formatDateRange({ from, to }: DateRangeValue): string {
  if (!from && !to) return "";
  if (!to || from === to) {
    const a = parts(from || to);
    return `${a.m} ${a.d}, ${a.y}`;
  }
  if (!from) {
    const b = parts(to);
    return `Until ${b.m} ${b.d}, ${b.y}`;
  }
  const a = parts(from);
  const b = parts(to);
  if (a.y !== b.y) return `${a.m} ${a.d}, ${a.y} – ${b.m} ${b.d}, ${b.y}`;
  if (a.m !== b.m) return `${a.m} ${a.d} – ${b.m} ${b.d}, ${b.y}`;
  return `${a.m} ${a.d} – ${b.d}, ${b.y}`;
}

/**
 * One click in the calendar. With no start yet — or a finished range, which
 * a new click replaces rather than nudging one end — the click starts a
 * range; with a start, it ends it, either side of the start.
 *
 * Returns the draft and whether it is finished (and so ready to apply).
 */
export function pickDay(
  draft: DateRangeValue,
  dayISO: string,
): { draft: DateRangeValue; done: boolean } {
  if (!draft.from || draft.to) {
    return { draft: { from: dayISO, to: "" }, done: false };
  }
  const [from, to] = dayISO < draft.from ? [dayISO, draft.from] : [draft.from, dayISO];
  return { draft: { from, to }, done: true };
}
