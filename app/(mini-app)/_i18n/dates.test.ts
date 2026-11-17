import { describe, expect, it } from "vitest";
import {
  formatDuration,
  formatMonthDay,
  formatShortDate,
  formatTicketDate,
  weekdayShort,
} from "./dates";

describe("dates", () => {
  it("matches today's English short date", () =>
    expect(formatShortDate("2026-10-24", "en")).toBe("Sat, Oct 24"));
  it("formats the Khmer short date", () =>
    expect(formatShortDate("2026-10-24", "km")).toBe("Sat, 24 តុលា"));
  it("adds the year", () => {
    expect(formatShortDate("2026-10-24", "en", { year: true })).toBe("Sat, Oct 24, 2026");
    expect(formatShortDate("2026-10-24", "km", { year: true })).toBe("Sat, 24 តុលា 2026");
  });
  it("names all twelve Khmer months", () =>
    expect(
      ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((m) =>
        formatMonthDay(`2026-${m}-01`, "km"),
      ),
    ).toEqual(["1 មករា", "1 កុម្ភៈ", "1 មីនា", "1 មេសា", "1 ឧសភា", "1 មិថុនា", "1 កក្កដា", "1 សីហា", "1 កញ្ញា", "1 តុលា", "1 វិច្ឆិកា", "1 ធ្នូ"]));
  it("formats the English month-day", () =>
    expect(formatMonthDay("2026-10-25", "en")).toBe("Oct 25"));
  it("keeps the weekday English", () =>
    expect(weekdayShort("2026-10-24")).toBe("Sat"));
  it("never shifts the day across timezones", () =>
    expect(formatShortDate("2026-01-01", "km")).toBe("Thu, 1 មករា"));
  it("formats ticket dates", () => {
    expect(formatTicketDate("2026-10-01", "en")).toBe("Thu, Oct 01, 2026");
    expect(formatTicketDate("2026-10-01", "km")).toBe("Thu, 01 តុលា 2026");
  });
  it("formats durations", () => {
    expect([30, 60, 90].map((m) => formatDuration(m, "en"))).toEqual(["30m", "1h", "1h 30m"]);
    expect([30, 60, 90].map((m) => formatDuration(m, "km"))).toEqual(["30 នាទី", "1 ម៉ោង", "1 ម៉ោង 30 នាទី"]);
  });

  // English output must stay identical to what the screens print today.
  it("equals toLocaleDateString('en-US') for every day of 2026 and 2028", () => {
    const pad = (n: number) => String(n).padStart(2, "0");
    for (const year of [2026, 2028]) {
      for (let m = 1; m <= 12; m++) {
        const days = new Date(year, m, 0).getDate();
        for (let d = 1; d <= days; d++) {
          const ymd = `${year}-${pad(m)}-${pad(d)}`;
          const local = new Date(`${ymd}T00:00:00`);
          expect(formatShortDate(ymd, "en")).toBe(
            local.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }),
          );
          expect(formatShortDate(ymd, "en", { year: true })).toBe(
            local.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }),
          );
          expect(formatTicketDate(ymd, "en")).toBe(
            local.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "2-digit", year: "numeric" }),
          );
        }
      }
    }
  });
});
