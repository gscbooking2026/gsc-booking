import { describe, expect, it } from "vitest";
import { maskPhone, phoneDigits } from "./phone";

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

describe("maskPhone", () => {
  it("keeps the operator prefix and last three digits", () => {
    expect(maskPhone("012 345 678")).toBe("012 *** 678");
    expect(maskPhone("097-345-6789")).toBe("097 *** 789");
  });

  it("reads +855 / 855 as the leading 0", () => {
    expect(maskPhone("+855 12 345 678")).toBe("012 *** 678");
    expect(maskPhone("855973456789")).toBe("097 *** 789");
  });

  it("hides most of a number too short to be real", () => {
    expect(maskPhone("12345")).toBe("***45");
  });

  it("is null without a number", () => {
    expect(maskPhone(null)).toBeNull();
    expect(maskPhone("  ")).toBeNull();
  });
});
