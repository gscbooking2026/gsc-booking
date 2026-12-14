import { describe, expect, it } from "vitest";
import { splitDiscount } from "./multi-court";

describe("splitDiscount", () => {
  it("splits by base, rounding to cents", () => {
    expect(splitDiscount(6.8, [44, 24])).toEqual([4.4, 2.4]);
  });

  it("gives the last share the remainder", () => {
    expect(splitDiscount(5, [24, 24, 24])).toEqual([1.67, 1.67, 1.66]);
  });

  it("splits evenly", () => {
    expect(splitDiscount(4.8, [24, 24])).toEqual([2.4, 2.4]);
  });

  it("gives one booking the whole discount", () => {
    expect(splitDiscount(3, [30])).toEqual([3]);
  });

  it("returns zeros for no discount or zero bases", () => {
    expect(splitDiscount(0, [24, 24])).toEqual([0, 0]);
    expect(splitDiscount(5, [0, 0])).toEqual([0, 0]);
  });

  it("never gives a zero-base booking a share, nor a negative one", () => {
    const shares = splitDiscount(0.01, [1, 1, 0]);
    expect(shares.every((s) => s >= 0)).toBe(true);
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(0.01, 10);
    expect(shares[2]).toBe(0);
  });

  it("puts the remainder on the last booking with a base", () => {
    expect(splitDiscount(5, [24, 0, 24])).toEqual([2.5, 0, 2.5]);
  });

  it("caps earlier shares at what is left", () => {
    expect(splitDiscount(0.02, [1, 1, 1, 1])).toEqual([0.01, 0.01, 0, 0]);
  });

  it("never goes negative and always adds up to the discount", () => {
    for (const discount of [0.01, 0.02, 0.05, 1, 6.8]) {
      for (const bases of [[1, 1, 1, 1], [3, 1, 1], [24, 24, 24], [44, 24]]) {
        const shares = splitDiscount(discount, bases);
        expect(shares.every((s) => s >= 0)).toBe(true);
        expect(Math.round(shares.reduce((a, b) => a + b, 0) * 100)).toBe(
          Math.round(discount * 100),
        );
      }
    }
  });
});
