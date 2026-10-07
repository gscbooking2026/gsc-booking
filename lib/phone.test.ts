import { describe, expect, it } from "vitest";
import { phoneDigits, samePhone } from "./phone";

describe("phoneDigits", () => {
  it("keeps only the digits", () => {
    expect(phoneDigits("012 345-678")).toBe("012345678");
    expect(phoneDigits("+855 (12) 345 678")).toBe("85512345678");
  });

  it("treats a missing number as empty", () => {
    expect(phoneDigits(null)).toBe("");
    expect(phoneDigits(undefined)).toBe("");
  });
});

describe("samePhone", () => {
  it("matches the same number typed differently", () => {
    expect(samePhone("012 345 678", "012-345-678")).toBe(true);
  });

  it("does not match different numbers", () => {
    expect(samePhone("012 345 678", "012 345 679")).toBe(false);
  });

  it("never matches a fragment too short to be a number", () => {
    expect(samePhone("012", "012")).toBe(false);
    expect(samePhone("", null)).toBe(false);
  });
});
