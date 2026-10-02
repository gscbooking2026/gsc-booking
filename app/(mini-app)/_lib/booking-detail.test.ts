import { describe, expect, it } from "vitest";
import { bookingTimeRange, canPreviewBooking, paidWithLabel, ticketPayment } from "./booking-detail";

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
    expect(paidWithLabel(["khqr"])).toBe("Paid with ABA PayWay");
    expect(paidWithLabel(["credits", "khqr"])).toBe("Paid with Credits + ABA PayWay");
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

describe("ticketPayment", () => {
  it("keeps the full total beside an older part-credit booking (GSC-0341: $5 credits + $8 ABA)", () => {
    expect(ticketPayment({ total: 13, creditApplied: 5 })).toEqual({ credits: 5, total: 13 });
  });
  it("shows the full total, not $0.00, when credits paid it all (GSC-0339)", () => {
    expect(ticketPayment({ total: 13.5, creditApplied: 13.5 })).toEqual({ credits: 13.5, total: 13.5 });
  });
  it("shows just the total when no credits were used", () => {
    expect(ticketPayment({ total: 18, creditApplied: 0 })).toEqual({ credits: null, total: 18 });
  });
});
