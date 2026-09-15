import { describe, expect, it } from "vitest";
import { refundAmountForCancellation } from "./refund-policy";

describe("refundAmountForCancellation", () => {
  it("refunds the booking total when the booking was paid with credit", () => {
    expect(refundAmountForCancellation(12, -12)).toBe(12);
  });

  it("refunds nothing when the booking never debited credit", () => {
    // A staff walk-in settled in cash at the desk: the court is freed, but no
    // money moves, or cancelling would mint credit the customer never paid.
    expect(refundAmountForCancellation(12, null)).toBe(0);
  });

  it("never refunds more than was actually debited", () => {
    // updateBooking re-prices and rewrites `total` without touching the
    // original debit, so a staff price rise after payment leaves total above
    // what the customer paid. Refund what they paid, not what it now costs.
    expect(refundAmountForCancellation(20, -12)).toBe(12);
  });

  it("refunds the total when a staff edit lowered the price below the debit", () => {
    // The opposite drift: the customer is owed the lower current total, and
    // the difference stays a manual ledger adjustment for staff to settle.
    expect(refundAmountForCancellation(8, -12)).toBe(8);
  });

  it("treats a fully-discounted booking as nothing to refund", () => {
    expect(refundAmountForCancellation(0, -0)).toBe(0);
  });

  it("ignores a debit recorded with the wrong sign rather than charging again", () => {
    // Defensive: every booking debit is written negative by
    // debitCustomerCreditTx. A positive one here would mean a refund row was
    // matched as if it were the payment, so refund nothing and let staff look.
    expect(refundAmountForCancellation(12, 12)).toBe(0);
  });
});
