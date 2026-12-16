/**
 * Pure layout logic for the panel live screen — no React, so it's unit-tested
 * directly (board.test.ts).
 *
 * One panel per screen, always in columns: courts across, hours down, every court
 * and every hour at once — nothing pages or rotates. The panel's `columns` is its
 * column count: fewer courts than that keep the 1/N width and leave the right side
 * empty; more courts than that all squeeze into the one row. The board is a CSS
 * grid whose tracks are `minmax(0, 1fr)`, which always fills the viewport exactly
 * and can never scroll; what's left to decide here is how big the text can be.
 */

export type Tier = "full" | "compact" | "dense";

/** Pixel constants — keep in step with the classes in live-client.tsx. */
export const BOARD = {
  GAP: 3, // between cells
  TIME_GUTTER: 52, // the hour labels down the left
  HEAD: 30, // court-header row
};

export type Fit = {
  tier: Tier;
  /** px of one hour down the board. */
  hourPx: number;
  /** px of one court column. */
  courtPx: number;
  /** Width of the time gutter. */
  labelCol: number;
  /** Court columns on the board: the panel's count, or every court when it has more. */
  tracks: number;
};

/** Sizes one panel's board into a `width` × `height` box. */
export function fitBoard({
  columns,
  courts,
  hours,
  width,
  height,
}: {
  columns: number;
  courts: number;
  hours: number;
  width: number;
  height: number;
}): Fit {
  const h = Math.max(hours, 1);
  const tracks = Math.max(Math.floor(columns), courts, 1);
  const labelCol = BOARD.TIME_GUTTER;
  const across = Math.max(width - labelCol, 0); // room for the court columns
  const down = Math.max(height - BOARD.HEAD, 0); // room for the hour rows

  const courtPx = (across - BOARD.GAP * (tracks - 1)) / tracks;
  const hourPx = (down - BOARD.GAP * (h - 1)) / h;

  return { tier: tierFor(hourPx), hourPx, courtPx, labelCol, tracks };
}

/** Text size follows how tall one hour row is. Boundaries from SPEC §5.3. */
export function tierFor(hourPx: number): Tier {
  if (hourPx >= 34) return "full";
  if (hourPx >= 20) return "compact";
  return "dense";
}

/**
 * Where the current-time line sits: the half-hour row it falls in and how far down
 * that row (0–1). Null when `now` isn't on the board's date or falls outside its
 * hours.
 */
export function nowMark({
  date,
  today,
  nowMinutes,
  firstHour,
  hours,
}: {
  date: string;
  today: string;
  nowMinutes: number;
  firstHour: number;
  hours: number;
}) {
  if (date !== today) return null;
  const offset = nowMinutes - firstHour * 60;
  if (offset < 0 || offset >= hours * 60) return null;
  return { half: Math.floor(offset / 30), fraction: (offset % 30) / 30 };
}

// ─── Cells → segments ────────────────────────────────────────────────────────

/** The fields of a snapshot half-hour cell this screen reads. */
export type Cell = {
  hour: string; // "HH:MM", on the hour or half hour
  fullCourtRate: string | null;
  perPersonRate: string | null;
  booking: {
    id: string;
    no: string | null;
    customerName: string;
    status: string;
    total: string | null;
    /** Already masked on the server ("012 *** 678"); null when the customer has none. */
    phone: string | null;
  } | null;
  block: { id: string; reason: string | null } | null;
};

export type SegmentKind = "open" | "booked" | "blocked";

/** One drawn block: a booking over all its half hours, or an open / maintenance
 *  hour (or the half of one that the other half's booking leaves). Positions are
 *  in half hours from the board's first hour. */
export type Segment = {
  kind: SegmentKind;
  start: number;
  span: number;
  /** Start mark, "HH:MM", and length — for the past / now checks and the tooltip. */
  hour: string;
  minutes: number;
  /** Open / blocked cells: the price of the whole segment. */
  rate: number | null;
  booking: Cell["booking"];
  block: Cell["block"];
};

const toHalf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 2 + (m >= 30 ? 1 : 0);
};

/** The board's hour window: from the earliest open hour of any court on it to the
 *  end of the latest. Hours a court doesn't open are left empty on its line. */
export function hourWindow(courts: { hours: Pick<Cell, "hour">[] }[]) {
  let first = Infinity;
  let last = -Infinity;
  for (const court of courts) {
    for (const cell of court.hours) {
      const hour = Number(cell.hour.slice(0, 2));
      first = Math.min(first, hour);
      last = Math.max(last, hour);
    }
  }
  if (!Number.isFinite(first)) return { firstHour: 6, hours: 18 }; // nothing open: an empty 06–24 day
  return { firstHour: first, hours: last - first + 1 };
}

/**
 * Turns a court's raw half-hour cells into the blocks the board draws:
 * - a booking is ONE segment across every consecutive half hour it holds;
 * - an open or maintenance hour is one segment when both halves agree, else two;
 * - `offline` (the whole court is in maintenance) turns every unbooked cell into
 *   a maintenance one, the same as the Live Courts board.
 */
export function segmentsOf(cells: Cell[], firstHour: number, offline = false): Segment[] {
  const sorted = [...cells].sort((a, b) => a.hour.localeCompare(b.hour));
  const segments: Segment[] = [];

  for (const cell of sorted) {
    const half = toHalf(cell.hour) - firstHour * 2;
    const kind: SegmentKind = cell.booking ? "booked" : cell.block || offline ? "blocked" : "open";
    const rawRate = cell.fullCourtRate ?? cell.perPersonRate;
    const rate = rawRate == null || !Number.isFinite(Number(rawRate)) ? null : Number(rawRate);
    const prev = segments[segments.length - 1];

    const contiguous = prev != null && prev.start + prev.span === half;
    const sameBooking = kind === "booked" && prev?.kind === "booked" && prev.booking?.id === cell.booking?.id;
    // Open / maintenance halves only pair up inside one clock hour.
    const sameHour =
      kind !== "booked" && prev?.kind === kind && prev.span === 1 && prev.hour.endsWith(":00") && half % 2 === 1;

    if (contiguous && (sameBooking || sameHour)) {
      prev.span += 1;
      prev.minutes += 30;
      prev.rate = prev.rate == null || rate == null ? prev.rate ?? rate : prev.rate + rate;
      continue;
    }
    segments.push({
      kind,
      start: half,
      span: 1,
      hour: cell.hour,
      minutes: 30,
      rate,
      booking: cell.booking,
      block: cell.block,
    });
  }
  return segments;
}

// ─── Text that fits ──────────────────────────────────────────────────────────

/** "Badminton Court 1" → "C1"; anything without a trailing number keeps its first
 *  three letters. For court headers too narrow for the full code. */
export function shortCourtLabel(code: string) {
  const num = code.match(/(\d+)\s*$/)?.[1];
  return num ? `C${Number(num)}` : code.slice(0, 3).toUpperCase();
}

/** SPEC §5.5 court header by width: full code + sport ≥ 150, code ≥ 80, else short. */
export function courtHeaderMode(widthPx: number): "full" | "code" | "short" {
  if (widthPx >= 150) return "full";
  if (widthPx >= 80) return "code";
  return "short";
}

export const FONT_PX: Record<Tier, number> = { full: 13, compact: 11, dense: 10 };

/**
 * How a booking block lays out its facts — booking no. (never cut), payment status,
 * customer (cut first), masked phone, total — given the block's size (SPEC §5.5):
 * - `two-line`: "GSC-0701 ··· $24.00" over "Customer · 012 *** 678 ··· [Paid]"
 *   (2+ lines, ≥ 118px wide);
 * - `one-line`: "GSC-0701 · Customer · 012 *** 678 ··· [Paid] $24.00" (1 line, wide);
 * - `stacked`: one fact per line, as many lines as fit (narrow).
 */
export function bookingBlockMode(widthPx: number, heightPx: number, tier: Tier) {
  const lineHeight = FONT_PX[tier] * 1.3;
  const lines = Math.max(1, Math.floor((heightPx - 6) / lineHeight));
  if (widthPx >= 118) return { mode: lines >= 2 ? ("two-line" as const) : ("one-line" as const), lines };
  return { mode: "stacked" as const, lines: Math.min(lines, 5) };
}
