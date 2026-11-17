import { describe, expect, it } from "vitest";
import { refundAmountForCancellation } from "./refund-policy";

describe("refundAmountForCancellation", () => {
  it("refunds the booking total when the booking was paid with credit", () => {
    expect(refundAmountForCancellation(12, -12, null)).toBe(12);
  });

  it("refunds nothing when the booking never paid through either source", () => {
    // A staff walk-in settled in cash at the desk: the court is freed, but no
    // money moves, or cancelling would mint credit the customer never paid.
    expect(refundAmountForCancellation(12, null, null)).toBe(0);
  });

  it("never refunds more than was actually debited", () => {
    // updateBooking re-prices and rewrites `total` without touching the
    // original debit, so a staff price rise after payment leaves total above
    // what the customer paid. Refund what they paid, not what it now costs.
    expect(refundAmountForCancellation(20, -12, null)).toBe(12);
  });

  it("refunds the total when a staff edit lowered the price below the debit", () => {
    // The opposite drift: the customer is owed the lower current total, and
    // the difference stays a manual ledger adjustment for staff to settle.
    expect(refundAmountForCancellation(8, -12, null)).toBe(8);
  });

  it("treats a fully-discounted booking as nothing to refund", () => {
    expect(refundAmountForCancellation(0, -0, null)).toBe(0);
  });

  it("refunds nothing when the ledger nets to credit already given back and nothing else paid", () => {
    // A positive net is money that already went back as credit (2026-11-12:
    // the ledger is passed netted), not a payment to refund against.
    expect(refundAmountForCancellation(12, 12, null)).toBe(0);
  });

  // 2026-11-12: the ledger arrives as a signed net. Credit already given back
  // comes off what the bank half paid, so a cancel never refunds it twice.
  describe("a ledger that nets to credit given back", () => {
    it("KHQR $15, cheaper change ($8 back), staff raised the total to $20 -> refunds 7", () => {
      expect(refundAmountForCancellation(20, 8, 15)).toBe(7);
    });

    it("an ABA booking cancelled with refund, reopened, cancelled again -> 0", () => {
      expect(refundAmountForCancellation(20, 20, 20)).toBe(0);
    });

    it("a credit-paid booking cancelled with refund, reopened, cancelled again -> 0", () => {
      // -20 debit + 20 refund nets to 0.
      expect(refundAmountForCancellation(20, 0, null)).toBe(0);
    });

    it("rounds the net to whole cents", () => {
      expect(refundAmountForCancellation(50, -0.1, 0.2)).toBe(0.3);
    });
  });

  // C1: an ABA-paid booking writes no credit-ledger row at all (by design —
  // ARCHITECTURE.md line 102), so its proof of payment is a confirmed Payment
  // row instead. Before this fix, refundAmountForCancellation only ever looked
  // at the ledger and an ABA-paid booking always refunded $0.
  describe("an ABA-paid booking (no ledger row, a confirmed Payment instead)", () => {
    it("refunds the booking total from the confirmed Payment amount", () => {
      expect(refundAmountForCancellation(20, null, 20)).toBe(20);
    });

    it("never refunds more than the confirmed Payment amount", () => {
      expect(refundAmountForCancellation(30, null, 20)).toBe(20);
    });

    it("refunds the (lower) current total when a staff edit reduced the price below what was paid", () => {
      expect(refundAmountForCancellation(8, null, 20)).toBe(8);
    });

    it("ignores a zero or negative confirmed-payment amount rather than refunding it", () => {
      expect(refundAmountForCancellation(20, null, 0)).toBe(0);
      expect(refundAmountForCancellation(20, null, -5)).toBe(0);
    });
  });

  // A split booking carries BOTH, routinely — that is the ordinary shape of
  // the feature, not an anomaly: credits cover what they can and ABA takes the
  // rest, so the ledger debit and the confirmed Payment are two halves of one
  // payment. Summing them is the whole point of this function; treating them
  // as alternatives would silently refund half of every split booking.
  describe("a split booking, which carries both a credit debit and a confirmed Payment", () => {
    it("sums the two halves — the case the spec names: $24 booking, $15 of credit, $9 to the bank", () => {
      expect(refundAmountForCancellation(24, -15, 9)).toBe(24);
    });

    it("still caps the sum at the booking total — never refunded past what was owed", () => {
      expect(refundAmountForCancellation(20, -12, 20)).toBe(20);
    });

    it("refunds the full sum when it doesn't exceed the total", () => {
      expect(refundAmountForCancellation(50, -12, 20)).toBe(32);
    });
  });
});
