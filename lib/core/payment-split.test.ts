import { describe, expect, it } from "vitest";
import { resolveCreditSpend, splitPayment } from "./payment-split";

describe("splitPayment", () => {
  it("puts the whole total on the bank when there is no credit", () => {
    expect(splitPayment(24, 0)).toEqual({ creditApplied: 0, bankDue: 24 });
  });

  it("puts the whole total on credit when the balance covers it", () => {
    expect(splitPayment(24, 40)).toEqual({ creditApplied: 24, bankDue: 0 });
  });

  it("spends the exact balance and bills the rest when credit falls short", () => {
    expect(splitPayment(24, 15)).toEqual({ creditApplied: 15, bankDue: 9 });
  });

  /* The boundary that decides whether a checkout is opened at all. */
  it("opens no bank charge when the balance exactly equals the total", () => {
    expect(splitPayment(24, 24)).toEqual({ creditApplied: 24, bankDue: 0 });
  });

  /* A coupon can take the total to zero; PayWay rejects an amount of 0.00,
   * so this must never produce a bank charge. */
  it("charges nothing at all for a zero total", () => {
    expect(splitPayment(0, 15)).toEqual({ creditApplied: 0, bankDue: 0 });
  });

  /* Defensive: a negative balance is a data problem, not a licence to bill a
   * negative amount or to credit the customer for booking. */
  it("treats a negative balance as no credit", () => {
    expect(splitPayment(24, -5)).toEqual({ creditApplied: 0, bankDue: 24 });
  });

  /* Both halves must be whole cents, and must still sum to the total. Naive
   * subtraction on floats gives 0.7000000000000002 here. */
  it("keeps both halves at whole cents that sum back to the total", () => {
    const { creditApplied, bankDue } = splitPayment(12.3, 11.6);

    expect(creditApplied).toBe(11.6);
    expect(bankDue).toBe(0.7);
    expect(creditApplied + bankDue).toBeCloseTo(12.3, 10);
  });

  /* Defensive, same spirit as the negative-balance case: a non-finite total
   * must never fail open into "nothing owed, hold nothing, debit nothing" —
   * `NaN > 0` and `NaN === 0` are both false, which is exactly the shape a
   * caller gating on bankDue would misread as a fully-settled $0 booking. */
  it("treats a non-finite total as zero rather than failing open", () => {
    expect(splitPayment(NaN, 15)).toEqual({ creditApplied: 0, bankDue: 0 });
  });

  /* Unreachable today (creditBalance is a non-nullable Decimal), but a
   * non-finite balance must apply no credit rather than propagate NaN into
   * both halves of the split. */
  it("treats a non-finite balance as no credit available", () => {
    expect(splitPayment(24, NaN)).toEqual({ creditApplied: 0, bankDue: 24 });
  });
});

/* Staff can spend a chosen amount of a customer's credit on a walk-in, not
 * just "all of it" (2026-09-25). The drawer limits the input, but this is a
 * money path, so the server re-judges it from the balance it reads itself. */
describe("resolveCreditSpend", () => {
  it("spends what the balance covers when no amount is given — today's behaviour", () => {
    expect(resolveCreditSpend(24, 15, undefined)).toEqual({ ok: true, creditApplied: 15, bankDue: 9 });
    expect(resolveCreditSpend(24, 40, null)).toEqual({ ok: true, creditApplied: 24, bankDue: 0 });
  });

  it("spends exactly the chosen amount and leaves the rest for the counter", () => {
    expect(resolveCreditSpend(24, 40, 10)).toEqual({ ok: true, creditApplied: 10, bankDue: 14 });
  });

  it("accepts the full amount it can cover", () => {
    expect(resolveCreditSpend(24, 40, 24)).toEqual({ ok: true, creditApplied: 24, bankDue: 0 });
    expect(resolveCreditSpend(24, 15, 15)).toEqual({ ok: true, creditApplied: 15, bankDue: 9 });
  });

  it("keeps the two halves summing to the total in whole cents", () => {
    expect(resolveCreditSpend(18.5, 40, 7.25)).toEqual({ ok: true, creditApplied: 7.25, bankDue: 11.25 });
  });

  it("refuses zero, negative or non-numbers", () => {
    for (const amount of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(resolveCreditSpend(24, 40, amount), String(amount)).toEqual({ ok: false, reason: "not-positive" });
    }
  });

  it("refuses more than the customer's balance", () => {
    expect(resolveCreditSpend(24, 15, 15.01)).toEqual({ ok: false, reason: "exceeds-balance" });
  });

  it("refuses more than the booking total", () => {
    expect(resolveCreditSpend(24, 40, 24.01)).toEqual({ ok: false, reason: "exceeds-total" });
  });

  it("refuses fractions of a cent", () => {
    expect(resolveCreditSpend(24, 40, 10.005)).toEqual({ ok: false, reason: "too-precise" });
  });
});
