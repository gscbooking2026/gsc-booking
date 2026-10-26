import { describe, expect, it } from "vitest";
import {
  type Cell,
  bookingBlockMode,
  clipToPage,
  courtHeaderMode,
  fitBoard,
  hourWindow,
  pagesOf,
  segmentsOf,
  shortCourtLabel,
  tierFor,
} from "./board";

const HOURS = 18; // 06:00–24:00

describe("fitBoard", () => {
  it("fits 8 courts in columns at 1920×1080 on one page, full tier", () => {
    const fit = fitBoard({ layout: "columns", courts: 8, hours: HOURS, width: 1800, height: 900 });
    expect(fit.courtsPerPage).toBe(8);
    expect(fit.hoursPerPage).toBe(HOURS);
    expect(fit.tier).toBe("full");
  });

  it("fits 8 courts in rows at 1920×1080 on one page", () => {
    const fit = fitBoard({ layout: "rows", courts: 8, hours: HOURS, width: 1800, height: 900 });
    expect(pagesOf(8, HOURS, fit)).toHaveLength(1);
    expect(fit.tier).toBe("full");
  });

  it("still fits at 1280×720", () => {
    for (const layout of ["columns", "rows"] as const) {
      const fit = fitBoard({ layout, courts: 12, hours: HOURS, width: 1180, height: 560 });
      expect(pagesOf(12, HOURS, fit)).toHaveLength(1);
    }
  });

  it("pages courts on a phone in columns: 12 courts can't each get 36px across 390px", () => {
    const fit = fitBoard({ layout: "columns", courts: 12, hours: HOURS, width: 358, height: 640 });
    const pages = pagesOf(12, HOURS, fit);
    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(fit.courtPx).toBeGreaterThanOrEqual(36);
    // Evenly split — no lone straggler page.
    expect(pages.map((p) => p.courtEnd - p.courtStart)).toEqual([6, 6]);
  });

  it("pages hours on a phone in rows: 18 hours can't each get 36px", () => {
    const fit = fitBoard({ layout: "rows", courts: 4, hours: HOURS, width: 358, height: 640 });
    expect(fit.hoursPerPage).toBeLessThan(HOURS);
    expect(fit.hourPx).toBeGreaterThanOrEqual(36);
    expect(fit.labelCol).toBe(64);
    const pages = pagesOf(4, HOURS, fit);
    expect(pages.at(-1)?.hourEnd).toBe(HOURS);
  });

  it("treats an empty panel as one page", () => {
    const fit = fitBoard({ layout: "columns", courts: 0, hours: HOURS, width: 1800, height: 900 });
    expect(pagesOf(0, HOURS, fit)).toHaveLength(1);
  });
});

describe("tierFor", () => {
  it.each([
    ["columns", 34, 100, "full"],
    ["columns", 33.9, 100, "compact"],
    ["columns", 20, 100, "compact"],
    ["columns", 19.9, 100, "dense"],
    ["rows", 100, 34, "full"],
    ["rows", 100, 19, "dense"],
  ] as const)("%s hour=%s court=%s → %s", (layout, hourPx, courtPx, tier) => {
    expect(tierFor(layout, hourPx, courtPx)).toBe(tier);
  });
});

function cell(hour: string, extra: Partial<Cell> = {}): Cell {
  return { hour, fullCourtRate: "6", perPersonRate: null, booking: null, block: null, ...extra };
}
const booking = (id: string) => ({ id, no: `GSC-${id}`, customerName: "Sok Dara", status: "paid", total: "24" });

describe("segmentsOf", () => {
  it("pairs the two open halves of an hour into one priced segment", () => {
    const segs = segmentsOf([cell("06:00"), cell("06:30"), cell("07:00"), cell("07:30")], 6);
    expect(segs.map((s) => [s.kind, s.start, s.span, s.rate])).toEqual([
      ["open", 0, 2, 12],
      ["open", 2, 2, 12],
    ]);
  });

  it("draws a booking as ONE segment across every half hour it holds", () => {
    const b = booking("1");
    const segs = segmentsOf(
      [cell("09:00", { booking: b }), cell("09:30", { booking: b }), cell("10:00", { booking: b }), cell("10:30")],
      6,
    );
    expect(segs.map((s) => [s.kind, s.start, s.span, s.minutes])).toEqual([
      ["booked", 6, 3, 90],
      ["open", 9, 1, 30],
    ]);
  });

  it("keeps back-to-back bookings apart", () => {
    const segs = segmentsOf([cell("09:00", { booking: booking("1") }), cell("09:30", { booking: booking("2") })], 6);
    expect(segs).toHaveLength(2);
  });

  it("doesn't pair halves across an hour boundary", () => {
    const segs = segmentsOf([cell("09:30"), cell("10:00")], 6);
    expect(segs.map((s) => s.span)).toEqual([1, 1]);
  });

  it("leaves a gap for hours the court doesn't open", () => {
    const segs = segmentsOf([cell("06:00"), cell("06:30"), cell("09:00"), cell("09:30")], 6);
    expect(segs.map((s) => s.start)).toEqual([0, 6]);
  });

  it("turns every unbooked cell into maintenance when the whole court is offline", () => {
    const segs = segmentsOf([cell("06:00"), cell("06:30"), cell("07:00", { booking: booking("1") })], 6, true);
    expect(segs.map((s) => s.kind)).toEqual(["blocked", "booked"]);
  });
});

describe("hourWindow", () => {
  it("runs from the earliest to the end of the latest open hour", () => {
    expect(hourWindow([{ hours: [cell("08:00"), cell("08:30")] }, { hours: [cell("06:30"), cell("23:30")] }])).toEqual({
      firstHour: 6,
      hours: 18,
    });
  });

  it("falls back to 06–24 when nothing is open", () => {
    expect(hourWindow([])).toEqual({ firstHour: 6, hours: 18 });
  });
});

describe("clipToPage", () => {
  const seg = segmentsOf([cell("09:00", { booking: booking("1") }), cell("09:30", { booking: booking("1") })], 6)[0];
  it("keeps a segment inside the page, re-based to the page start", () => {
    expect(clipToPage(seg, { hourStart: 2, hourEnd: 10 })).toEqual({ start: 2, span: 2 });
  });
  it("cuts a segment that crosses the page edge", () => {
    expect(clipToPage({ ...seg, span: 4 }, { hourStart: 0, hourEnd: 4 })).toEqual({ start: 6, span: 2 });
  });
  it("drops one outside the page", () => {
    expect(clipToPage(seg, { hourStart: 9, hourEnd: 18 })).toBeNull();
  });
});

describe("text fitting", () => {
  it("shortens court codes", () => {
    expect(shortCourtLabel("Badminton Court 01")).toBe("C1");
    expect(shortCourtLabel("Pickleball Court 12")).toBe("C12");
    expect(shortCourtLabel("Center")).toBe("CEN");
  });

  it.each([
    [150, "full"],
    [149, "code"],
    [80, "code"],
    [79, "short"],
  ] as const)("court header at %spx → %s", (w, mode) => {
    expect(courtHeaderMode(w)).toBe(mode);
  });

  it("lays a booking out by its size", () => {
    expect(bookingBlockMode(300, 80, "full").mode).toBe("two-line");
    expect(bookingBlockMode(300, 20, "full").mode).toBe("one-line");
    expect(bookingBlockMode(60, 80, "full")).toEqual({ mode: "stacked", lines: 3 });
    expect(bookingBlockMode(60, 20, "dense").lines).toBe(1);
  });
});
