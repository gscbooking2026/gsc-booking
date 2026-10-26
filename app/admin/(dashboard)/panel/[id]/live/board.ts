/**
 * Pure layout logic for the panel live screen — no React, so it's unit-tested
 * directly (board.test.ts).
 *
 * One panel per screen (PLAN §1), so the spec's multi-panel packing is not needed:
 * the board is a CSS grid whose tracks are `minmax(0, 1fr)`, which always fills the
 * viewport exactly and can never scroll. What's left to decide here is how big the
 * text can be (the tier) and, when cells would drop below a readable size, how to
 * split the board into pages that rotate instead.
 */

export type PanelLayout = "columns" | "rows";
export type Tier = "full" | "compact" | "dense";

/** Pixel constants — keep in step with the classes in live-client.tsx. */
export const BOARD = {
  GAP: 3, // between cells
  TIME_GUTTER: 52, // columns layout: the hour labels down the left
  NAME_COL: 150, // rows layout: the court names down the left
  NAME_COL_NARROW: 64, // …on a phone, where only "C1" fits
  HEAD: 30, // court-header row (columns) / hour-header row (rows)
  MIN_SLOT: 9, // columns: readable hour-row height (SPEC §5.3)
  MIN_CELL: 36, // columns: readable court-column width; rows: readable hour width
  MIN_ROW: 18, // rows: one line of text per court row
};

export type Fit = {
  tier: Tier;
  /** px of one hour along the time axis (height in columns, width in rows). */
  hourPx: number;
  /** px of one court across the court axis (width in columns, height in rows). */
  courtPx: number;
  /** Width of the left label column. */
  labelCol: number;
  /** Courts per page and hours per page — the full panel when it all fits. */
  courtsPerPage: number;
  hoursPerPage: number;
};

/**
 * Sizes one panel's board into a `width` × `height` box. When every court and hour
 * fits at a readable size the board is a single page; otherwise courts and/or
 * hours are split into the fewest, evenly sized pages that are readable.
 */
export function fitBoard({
  layout,
  courts,
  hours,
  width,
  height,
}: {
  layout: PanelLayout;
  courts: number;
  hours: number;
  width: number;
  height: number;
}): Fit {
  const n = Math.max(courts, 1);
  const h = Math.max(hours, 1);
  const labelCol =
    layout === "columns" ? BOARD.TIME_GUTTER : width < 640 ? BOARD.NAME_COL_NARROW : BOARD.NAME_COL;
  const across = Math.max(width - labelCol, 0); // room for the grid's own columns
  const down = Math.max(height - BOARD.HEAD, 0); // room for the grid's own rows

  // In `columns` courts run across and hours down; in `rows` the reverse.
  const courtRoom = layout === "columns" ? across : down;
  const hourRoom = layout === "columns" ? down : across;
  const minCourt = layout === "columns" ? BOARD.MIN_CELL : BOARD.MIN_ROW;
  const minHour = layout === "columns" ? BOARD.MIN_SLOT : BOARD.MIN_CELL;

  const courtCapacity = Math.max(1, Math.floor((courtRoom + BOARD.GAP) / (minCourt + BOARD.GAP)));
  const hourCapacity = Math.max(1, Math.floor((hourRoom + BOARD.GAP) / (minHour + BOARD.GAP)));

  // Fewest pages on each axis, then spread evenly so no page is a lone straggler.
  const courtPages = Math.ceil(n / courtCapacity);
  const hourPages = Math.ceil(h / hourCapacity);
  const courtsPerPage = Math.ceil(n / courtPages);
  const hoursPerPage = Math.ceil(h / hourPages);

  const courtPx = (courtRoom - BOARD.GAP * (courtsPerPage - 1)) / courtsPerPage;
  const hourPx = (hourRoom - BOARD.GAP * (hoursPerPage - 1)) / hoursPerPage;

  return { tier: tierFor(layout, hourPx, courtPx), hourPx, courtPx, labelCol, courtsPerPage, hoursPerPage };
}

/** Text size follows how thick a booking block is: its height in `columns` (one
 *  hour row), its height in `rows` (one court row). Boundaries from SPEC §5.3. */
export function tierFor(layout: PanelLayout, hourPx: number, courtPx: number): Tier {
  const thickness = layout === "columns" ? hourPx : courtPx;
  if (thickness >= 34) return "full";
  if (thickness >= 20) return "compact";
  return "dense";
}

export type Page = { courtStart: number; courtEnd: number; hourStart: number; hourEnd: number };

/** Every page, courts-major: all hour windows of the first court chunk, then the next. */
export function pagesOf(courts: number, hours: number, fit: Pick<Fit, "courtsPerPage" | "hoursPerPage">): Page[] {
  const pages: Page[] = [];
  for (let c = 0; c < Math.max(courts, 1); c += fit.courtsPerPage) {
    for (let hr = 0; hr < Math.max(hours, 1); hr += fit.hoursPerPage) {
      pages.push({
        courtStart: c,
        courtEnd: Math.min(c + fit.courtsPerPage, courts),
        hourStart: hr,
        hourEnd: Math.min(hr + fit.hoursPerPage, hours),
      });
    }
  }
  return pages;
}

// ─── Cells → segments ────────────────────────────────────────────────────────

/** The fields of a snapshot half-hour cell this screen reads. */
export type Cell = {
  hour: string; // "HH:MM", on the hour or half hour
  fullCourtRate: string | null;
  perPersonRate: string | null;
  booking: { id: string; no: string; customerName: string; status: string; total: string | null } | null;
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

/** Clips a segment to a page's hour window; null when it falls outside. */
export function clipToPage(segment: Segment, page: Pick<Page, "hourStart" | "hourEnd">) {
  const from = Math.max(segment.start, page.hourStart * 2);
  const to = Math.min(segment.start + segment.span, page.hourEnd * 2);
  if (to <= from) return null;
  return { start: from - page.hourStart * 2, span: to - from };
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
 * How a booking block lays out its three facts — booking no. (never cut), customer
 * (cut first), total — given the block's size (SPEC §5.5):
 * - `two-line`: "GSC-0701 ··· $24.00" over the customer (2+ lines, ≥ 118px wide);
 * - `one-line`: "GSC-0701 · Customer ··· $24.00" (1 line, wide);
 * - `stacked`: one fact per line, as many lines as fit (narrow).
 */
export function bookingBlockMode(widthPx: number, heightPx: number, tier: Tier) {
  const lineHeight = FONT_PX[tier] * 1.3;
  const lines = Math.max(1, Math.floor((heightPx - 6) / lineHeight));
  if (widthPx >= 118) return { mode: lines >= 2 ? ("two-line" as const) : ("one-line" as const), lines };
  return { mode: "stacked" as const, lines: Math.min(lines, 3) };
}
