import { describe, expect, it } from "vitest";
import {
  type Cell,
  bookingBlockMode,
  courtHeaderMode,
  fitBoard,
  hourWindow,
  nowMark,
  segmentsOf,
  shortCourtLabel,
  tierFor,
} from "./board";

const HOURS = 18; // 06:00–24:00

describe("fitBoard", () => {
  const box = { hours: HOURS, width: 1800, height: 900 };
  const quarter = (1800 - 52 - 3 * 3) / 4;

  it("draws 4 courts at 4 columns across the full width, every hour at once", () => {
    const fit = fitBoard({ columns: 4, courts: 4, ...box });
    expect(fit.tracks).toBe(4);
    expect(fit.courtPx).toBeCloseTo(quarter);
    expect(fit.hourPx).toBeCloseTo((900 - 30 - 3 * (HOURS - 1)) / HOURS);
    expect(fit.tier).toBe("full");
  });

  it("keeps the 1/4 width when there are fewer courts — the rest stays empty", () => {
    for (const courts of [2, 3]) {
      const fit = fitBoard({ columns: 4, courts, ...box });
      expect(fit.tracks).toBe(4);
      expect(fit.courtPx).toBeCloseTo(quarter);
    }
  });

  it("puts every court in the one row when there are more courts than columns", () => {
    const fit = fitBoard({ columns: 4, courts: 6, ...box });
    expect(fit.tracks).toBe(6);
    expect(fit.courtPx).toBeCloseTo((1800 - 52 - 3 * 5) / 6);
  });

  it("treats an empty panel as one column's worth of board", () => {
    expect(fitBoard({ columns: 4, courts: 0, ...box }).tracks).toBe(4);
  });
});

describe("tierFor", () => {
  it.each([
    [34, "full"],
    [33.9, "compact"],
    [20, "compact"],
    [19.9, "dense"],
  ] as const)("hour=%s → %s", (hourPx, tier) => {
    expect(tierFor(hourPx)).toBe(tier);
  });
});

describe("nowMark", () => {
  const base = { date: "2026-10-26", today: "2026-10-26", firstHour: 6, hours: 18 }; // 06:00–24:00

  it("places 14:45 halfway down the 14:30 row", () => {
    const mark = nowMark({ ...base, nowMinutes: 14 * 60 + 45 });
    expect(mark).toEqual({ half: 17, fraction: 0.5 });
  });

  it("is hidden on another date", () => {
    expect(nowMark({ ...base, today: "2026-10-27", nowMinutes: 600 })).toBeNull();
  });

  it("is hidden before the first hour and after the last", () => {
    expect(nowMark({ ...base, nowMinutes: 5 * 60 })).toBeNull();
    expect(nowMark({ ...base, hours: 9, nowMinutes: 15 * 60 })).toBeNull();
  });
});

function cell(hour: string, extra: Partial<Cell> = {}): Cell {
  return { hour, fullCourtRate: "6", perPersonRate: null, booking: null, block: null, ...extra };
}
const booking = (id: string) => ({ id, no: `GSC-${id}`, customerName: "Sok Dara", status: "paid", total: "24", phone: "012 *** 678" });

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
    expect(bookingBlockMode(60, 80, "full")).toEqual({ mode: "stacked", lines: 4 });
    expect(bookingBlockMode(60, 200, "full").lines).toBe(5);
    expect(bookingBlockMode(60, 20, "dense").lines).toBe(1);
  });
});
