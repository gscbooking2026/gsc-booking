import { describe, expect, it } from "vitest";
import { bookingTimeRange, canPreviewBooking, paidWithLabel } from "./booking-detail";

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
    expect(paidWithLabel(["credits"])).toBe("Paid by credit");
    expect(paidWithLabel(["khqr"])).toBe("Paid by KHQR");
    expect(paidWithLabel(["credits", "khqr"])).toBe("Paid by credit + KHQR");
  });
  it("is null when nothing recorded the payment", () => {
    expect(paidWithLabel([])).toBeNull();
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
