import { describe, expect, it } from "vitest";
import { formatStartAndDuration, relativeOrShortDate } from "./booking-card";

const now = new Date(2026, 9, 24, 10, 0); // local Sat 24 Oct 2026

describe("relativeOrShortDate", () => {
  it("says today and tomorrow", () => {
    expect(relativeOrShortDate(new Date(2026, 9, 24, 18).toISOString(), "en", now)).toBe("Today");
    expect(relativeOrShortDate(new Date(2026, 9, 25, 18).toISOString(), "km", now)).toBe("ថ្ងៃស្អែក");
    expect(relativeOrShortDate(new Date(2026, 9, 28, 18).toISOString(), "km", now)).toBe("28 តុលា");
  });
  it("keeps the English short date", () => {
    expect(relativeOrShortDate(new Date(2026, 9, 28, 18).toISOString(), "en", now)).toBe("Oct 28");
    expect(relativeOrShortDate(null, "en", now)).toBe("—");
  });
});

describe("formatStartAndDuration", () => {
  it("counts hours in both languages", () => {
    expect(formatStartAndDuration(["18:00", "18:30"], "en")).toBe("6:00 PM · 1 hour");
    expect(formatStartAndDuration(["18:00", "18:30", "19:00", "19:30"], "en")).toBe("6:00 PM · 2 hours");
    expect(formatStartAndDuration(["18:00", "18:30"], "km")).toBe("6:00 PM · 1 ម៉ោង");
  });
});
