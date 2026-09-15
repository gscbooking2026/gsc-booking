import { describe, expect, it } from "vitest";
import { amountsAgree, claimableStatesFor } from "./payments";

describe("claimableStatesFor", () => {
  it("lets an expired top-up still settle", () => {
    // The customer's money left their account. Our 15-minute timer lapsing is
    // our problem, not theirs — they get the credits they paid for.
    expect(claimableStatesFor("topup")).toEqual(["pending", "expired"]);
  });

  it("refuses to settle an expired booking payment", () => {
    // The slots were released when the hold lapsed and may already belong to
    // someone else. Confirming now would double-book the court; this is a
    // refund conversation instead.
    expect(claimableStatesFor("booking")).toEqual(["pending"]);
  });

  it("never includes a terminal state for either purpose", () => {
    for (const purpose of ["topup", "booking"]) {
      expect(claimableStatesFor(purpose)).not.toContain("confirmed");
      expect(claimableStatesFor(purpose)).not.toContain("failed");
    }
  });

  it("falls back to the strict set for an unrecognised purpose", () => {
    expect(claimableStatesFor("something-new")).toEqual(["pending"]);
  });
});

describe("amountsAgree", () => {
  it("accepts an exact match", () => {
    expect(amountsAgree(20, 20)).toBe(true);
  });

  it("accepts a match that differs only by float representation", () => {
    expect(amountsAgree(20.1 + 0.2, 20.3)).toBe(true);
  });

  it("rejects any real difference, however small", () => {
    expect(amountsAgree(20, 20.01)).toBe(false);
  });

  it("rejects a missing reported amount rather than assuming agreement", () => {
    // An absent total from PayWay is unknown, not equal. Crediting on
    // "undefined == what we expected" is how you grant credits for a payment
    // that never happened.
    expect(amountsAgree(undefined, 20)).toBe(false);
  });
});
