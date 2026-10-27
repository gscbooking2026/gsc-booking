import { describe, expect, it } from "vitest";
import { bookingDuration, bookingTimeRange, canPreviewBooking, paidWithLabel } from "./booking-detail";

describe("canPreviewBooking", () => {
  it("opens only paid bookings", () => {
    expect(canPreviewBooking({ status: "paid" })).toBe(true);
    expect(canPreviewBooking({ status: "completed" })).toBe(true);
    for (const status of ["pending", "cancelled", "expired", "failed"]) {
      expect(canPreviewBooking({ status })).toBe(false);
    }
  });
});

describe("paidWithLabel", () => {
  it("names each method, joining a split", () => {
    expect(paidWithLabel(["credits"], "en")).toBe("Paid by Credit");
    expect(paidWithLabel(["khqr"], "en")).toBe("Paid by KHQR");
    expect(paidWithLabel(["credits", "khqr"], "en")).toBe("Paid by Credit & KHQR");
  });
  it("joins Khmer methods with និង and keeps KHQR", () => {
    const s = paidWithLabel(["credits", "khqr"], "km")!;
    expect(s).toContain("ក្រេឌីត");
    expect(s).toContain("និង");
    expect(s).toContain("KHQR");
    expect(s).not.toContain("&");
  });
  it("is null when nothing recorded the payment", () => {
    expect(paidWithLabel([], "en")).toBeNull();
  });
});

describe("bookingTimeRange", () => {
  it("ends half an hour after the last mark, whatever the order", () => {
    expect(bookingTimeRange(["18:30", "18:00", "19:00"])).toMatch(/^0?6:00 PM - 0?7:30 PM$/);
  });
  it("reads — for a slotless booking", () => {
    expect(bookingTimeRange([])).toBe("—");
  });
});

describe("bookingDuration", () => {
  it("counts 30 minutes a mark", () => {
    expect(bookingDuration(["18:00", "18:30", "19:00"], "en")).toBe("1h 30m");
    expect(bookingDuration(["18:00", "18:30", "19:00"], "km")).toBe("1 ម៉ោង 30 នាទី");
  });
});
