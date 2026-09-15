import { describe, expect, it } from "vitest";
import { isTerminalBookingPaymentStatus } from "./book-client";

// Pins the one rule that nearly shipped wrong in Phase 1's top-up sheet and
// must not be re-broken here: `expired` is claimable (settlePayment can still
// land it — see claimableStatesFor in lib/core/payments.ts), so it is NOT a
// terminal poll status for the booking-payment confirming screen. Only a
// server-confirmed or server-failed verdict ends the poll.
describe("isTerminalBookingPaymentStatus", () => {
  it("is true for confirmed", () => {
    expect(isTerminalBookingPaymentStatus("confirmed")).toBe(true);
  });

  it("is true for failed", () => {
    expect(isTerminalBookingPaymentStatus("failed")).toBe(true);
  });

  it("is false for expired — stays claimable, keep polling (just more calmly)", () => {
    expect(isTerminalBookingPaymentStatus("expired")).toBe(false);
  });

  it("is false for pending", () => {
    expect(isTerminalBookingPaymentStatus("pending")).toBe(false);
  });

  it("is false for an unrecognized status", () => {
    expect(isTerminalBookingPaymentStatus("unknown")).toBe(false);
  });
});
