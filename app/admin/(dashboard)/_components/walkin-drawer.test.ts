import { describe, expect, it } from "vitest";
import { canCancelBooking } from "./walkin-drawer";

/* Live Courts now opens a booked cell straight into this drawer, so the drawer
 * carries the Cancel action the booking detail dialog used to own. The gate has
 * to stay exactly what that dialog enforced: cancelling is for a booking that
 * currently HOLDS its court hours, and only `confirmed` does.
 *
 * Getting this wrong is not cosmetic in either direction. Too loose and staff
 * "cancel" a booking that already gave its slots back — cancelBooking hands the
 * coupon use back a second time and, where the caller opts into a refund, can
 * pay it out again. Too tight and a no-show's court stays blocked with no way to
 * free it from the board. */
describe("canCancelBooking", () => {
  it("allows cancelling a confirmed booking", () => {
    expect(canCancelBooking("confirmed")).toBe(true);
  });

  it("refuses a booking that already gave its slots back", () => {
    expect(canCancelBooking("cancelled")).toBe(false);
    expect(canCancelBooking("expired")).toBe(false);
    expect(canCancelBooking("failed")).toBe(false);
  });

  it("refuses a pending booking, which is still holding for payment", () => {
    // `pending` is an ABA hold: expireStaleBookingHolds owns releasing it, and
    // a staff cancel racing that sweep is a fight over the same slot rows.
    expect(canCancelBooking("pending")).toBe(false);
  });

  it("refuses a status it doesn't recognise rather than guessing", () => {
    // A status added later must not become cancellable by default — that is
    // how a new hold state silently gains a second, unaudited release path.
    expect(canCancelBooking("some_future_status")).toBe(false);
    expect(canCancelBooking("")).toBe(false);
  });
});
