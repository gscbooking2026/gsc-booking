import { describe, expect, it } from "vitest";
import { splitPayment } from "./payment-split";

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
});
