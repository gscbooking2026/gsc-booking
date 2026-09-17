import { describe, expect, it } from "vitest";
import {
  creditedScreenCopy,
  isTerminalBookingPaymentStatus,
  paymentTotalRow,
} from "./book-client";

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

// Item 3: the spec (docs/superpowers/specs/2026-09-17-split-payment-booking-design.md,
// UI section) puts the bank amount IN the bold total row, and makes that row
// read "Paid with credits" when there is no bank half. As shipped, the bold
// row was the GROSS total sitting directly under a "−$15.00" credits line, so
// the biggest number on screen was the amount before the deduction — a
// customer reading it would not believe their credits had been applied.
//
// Not a component test (this repo's vitest runs a node environment with no
// jsdom, deliberately): the decision is a pure function, tested as one, and
// the JSX below just renders what it returns.
describe("paymentTotalRow", () => {
  it("is the bank half, labelled 'Pay with ABA', when a bank remainder is owed", () => {
    // A $24 booking with $15 of credit: the bold row is the $9 actually due
    // now, never the $24 the booking costs before credits.
    expect(paymentTotalRow(9, 24)).toEqual({ label: "Pay with ABA", amount: 9 });
  });

  it("reads 'Paid with credits' for the whole total when nothing is owed to the bank", () => {
    expect(paymentTotalRow(0, 24)).toEqual({ label: "Paid with credits", amount: 24 });
  });

  it("reads 'Paid with credits' for a $0 booking too — a coupon covering everything", () => {
    expect(paymentTotalRow(0, 0)).toEqual({ label: "Paid with credits", amount: 0 });
  });

  it("treats a one-cent remainder as a bank payment, not as paid with credits", () => {
    // PayWay accepts $0.01 (measured against the sandbox — see
    // lib/core/payment-split.ts), so this really does open a checkout.
    expect(paymentTotalRow(0.01, 24)).toEqual({ label: "Pay with ABA", amount: 0.01 });
  });
});

// Item 2: two different things land the customer on the "you've been
// credited" screen, and the copy used to assert the commoner one in both
// cases — telling a customer whose hold was perfectly fine that it "lapsed",
// and not telling them the thing they would most want to know: their credits
// were never taken.
describe("creditedScreenCopy", () => {
  it("says the hold lapsed only when the hold actually lapsed", () => {
    const copy = creditedScreenCopy("hold-expired");
    expect(copy.body).toMatch(/lapsed/);
    expect(copy.detail).toEqual({
      label: "Reason",
      value: "Hold expired before payment confirmed",
    });
  });

  it("never claims a hold expired when the balance was spent elsewhere", () => {
    const copy = creditedScreenCopy("balance-spent");
    expect(copy.body).not.toMatch(/laps|expir/i);
    expect(copy.detail?.value ?? "").not.toMatch(/laps|expir/i);
  });

  it("tells the balance-spent customer their credits were not taken", () => {
    const copy = creditedScreenCopy("balance-spent");
    expect(`${copy.body} ${copy.detail?.label} ${copy.detail?.value}`).toMatch(/credits/i);
    expect(copy.body).toMatch(/didn't take|weren't taken|not taken|still/i);
  });

  it("asserts no cause at all when the reason is unknown", () => {
    // A credited outcome whose cause this client doesn't recognise — a ledger
    // action written by a future path, or by staff. Still the right screen;
    // still no invented explanation.
    const copy = creditedScreenCopy(null);
    expect(copy.body).not.toMatch(/laps|expir|spent/i);
    expect(copy.detail).toBeNull();
  });

  it("gives every case a non-empty body", () => {
    for (const reason of ["hold-expired", "balance-spent", null] as const) {
      expect(creditedScreenCopy(reason).body.length).toBeGreaterThan(0);
    }
  });
});
