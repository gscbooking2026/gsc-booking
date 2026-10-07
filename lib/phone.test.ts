import { describe, expect, it } from "vitest";
import { phoneDigits } from "./phone";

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
