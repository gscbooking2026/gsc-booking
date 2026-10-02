import { describe, expect, it } from "vitest";
import { creditAllOrNothing } from "./payment-split";

describe("creditAllOrNothing", () => {
  it("puts the whole total on credit when the balance covers it", () => {
    expect(creditAllOrNothing(15, 50)).toEqual({ creditApplied: 15, bankDue: 0 });
  });

  it("uses credit when the balance is exactly the total", () => {
    expect(creditAllOrNothing(15, 15)).toEqual({ creditApplied: 15, bankDue: 0 });
  });

  // The rule the client asked for: $10 credit against $15 is NOT $10 + $5 —
  // the credit is left alone and the bank takes the whole $15.
  it("leaves credit untouched and bills the whole total when the balance falls short", () => {
    expect(creditAllOrNothing(15, 10)).toEqual({ creditApplied: 0, bankDue: 15 });
  });

  it("puts the whole total on the bank when there is no credit", () => {
    expect(creditAllOrNothing(20, 0)).toEqual({ creditApplied: 0, bankDue: 20 });
  });

  it("owes nothing anywhere on a $0 total", () => {
    expect(creditAllOrNothing(0, 0)).toEqual({ creditApplied: 0, bankDue: 0 });
    expect(creditAllOrNothing(0, 15)).toEqual({ creditApplied: 0, bankDue: 0 });
  });

  it("compares in whole cents", () => {
    expect(creditAllOrNothing(12.3, 12.299999)).toEqual({ creditApplied: 12.3, bankDue: 0 });
    expect(creditAllOrNothing(12.3, 12.29)).toEqual({ creditApplied: 0, bankDue: 12.3 });
  });

  it("treats non-finite inputs as 0", () => {
    expect(creditAllOrNothing(NaN, 15)).toEqual({ creditApplied: 0, bankDue: 0 });
    expect(creditAllOrNothing(24, NaN)).toEqual({ creditApplied: 0, bankDue: 24 });
    expect(creditAllOrNothing(24, -5)).toEqual({ creditApplied: 0, bankDue: 24 });
  });
});
