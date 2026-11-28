import { describe, expect, it } from "vitest";
import {
  type AvailableAddOn,
  bookingHoursOf,
  bookingPriceBreakdown,
  bookingTotalsWithAddOns,
  buildAddOnLines,
  couponBaseOfBooking,
  repriceAddOnLines,
} from "./add-on-rules";
import { couponDiscount } from "./coupon-rules";

const ballMachine: AvailableAddOn = { id: BigInt(1), name: "Ball machine", price: 5, couponApplicable: true, priceUnit: "booking" };
const racket: AvailableAddOn = { id: BigInt(2), name: "Racket rental", price: 1.5, couponApplicable: false, priceUnit: "booking" };
const available = [ballMachine, racket];

describe("buildAddOnLines", () => {
  it("prices each pick as price × quantity, with snapshots", () => {
    const result = buildAddOnLines(
      [
        { addOnId: "1", quantity: 1 },
        { addOnId: "2", quantity: 2 },
      ],
      available,
      1,
    );
    expect(result).toEqual({
      ok: true,
      lines: [
        { addOnId: BigInt(1), name: "Ball machine", price: 5, quantity: 1, amount: 5, couponApplicable: true, priceUnit: "booking", hours: null },
        { addOnId: BigInt(2), name: "Racket rental", price: 1.5, quantity: 2, amount: 3, couponApplicable: false, priceUnit: "booking", hours: null },
      ],
    });
  });

  it("refuses an add-on the branch doesn't offer (inactive, deleted, other branch)", () => {
    const result = buildAddOnLines([{ addOnId: "99", quantity: 1 }], available, 1);
    expect(result.ok).toBe(false);
  });

  it("refuses the same add-on twice", () => {
    const result = buildAddOnLines(
      [
        { addOnId: "1", quantity: 1 },
        { addOnId: "1", quantity: 2 },
      ],
      available,
      1,
    );
    expect(result).toEqual({ ok: false, reason: "Ball machine was added twice." });
  });

  it.each([0, 11, 1.5])("refuses quantity %s", (quantity) => {
    expect(buildAddOnLines([{ addOnId: "1", quantity }], available, 1).ok).toBe(false);
  });

  it("accepts the bounds 1 and 10", () => {
    expect(buildAddOnLines([{ addOnId: "1", quantity: 1 }], available, 1).ok).toBe(true);
    expect(buildAddOnLines([{ addOnId: "1", quantity: 10 }], available, 1).ok).toBe(true);
  });

  it("rounds the amount to cents", () => {
    const odd: AvailableAddOn = { id: BigInt(3), name: "Water", price: 0.35, couponApplicable: true, priceUnit: "booking" };
    const result = buildAddOnLines([{ addOnId: "3", quantity: 3 }], [odd], 1);
    expect(result.ok && result.lines[0].amount).toBe(1.05);
  });
});

describe("per-hour add-ons", () => {
  const perHour: AvailableAddOn = { ...ballMachine, priceUnit: "hour" };

  it("a 30-minute slot is half an hour", () => {
    expect(bookingHoursOf(2)).toBe(1);
    expect(bookingHoursOf(3)).toBe(1.5);
  });

  it.each([
    [1, 1, 5],
    [1.5, 1, 7.5],
    [2, 1, 10],
    [1.5, 2, 15],
  ])("%sh × qty %s → $%s", (hours, quantity, amount) => {
    const result = buildAddOnLines([{ addOnId: "1", quantity }], [perHour], hours);
    expect(result.ok && result.lines[0]).toMatchObject({ amount, hours, priceUnit: "hour" });
  });

  it("a per-booking add-on ignores the booking length", () => {
    const result = buildAddOnLines([{ addOnId: "2", quantity: 2 }], [racket], 3);
    expect(result.ok && result.lines[0]).toMatchObject({ amount: 3, hours: null });
  });

  it("a coupon-applicable per-hour line joins the coupon base at its hourly amount", () => {
    const built = buildAddOnLines(
      [
        { addOnId: "1", quantity: 1 },
        { addOnId: "2", quantity: 2 },
      ],
      [perHour, racket],
      1.5,
    );
    if (!built.ok) throw new Error(built.reason);
    expect(bookingTotalsWithAddOns(15, built.lines)).toEqual({
      subTotal: 25.5,
      couponBase: 22.5,
      addOnsTotal: 10.5,
    });
  });

  it("a new booking length re-prices per-hour lines at their booked price, nothing else", () => {
    const lines = [
      { price: 5, quantity: 1, priceUnit: "hour" as const, amount: 5, hours: 1 },
      { price: 1.5, quantity: 2, priceUnit: "booking" as const, amount: 3, hours: null },
    ];
    expect(repriceAddOnLines(lines, 2)).toEqual([
      { price: 5, quantity: 1, priceUnit: "hour", amount: 10, hours: 2 },
      { price: 1.5, quantity: 2, priceUnit: "booking", amount: 3, hours: null },
    ]);
  });
});

describe("bookingTotalsWithAddOns", () => {
  const lines = [
    { amount: 5, couponApplicable: true },
    { amount: 3, couponApplicable: false },
  ];

  it("subtotal is court + every add-on; coupon base leaves out the excluded ones", () => {
    expect(bookingTotalsWithAddOns(20, lines)).toEqual({
      subTotal: 28,
      couponBase: 25,
      addOnsTotal: 8,
    });
  });

  it("with no add-ons both equal the court subtotal", () => {
    expect(bookingTotalsWithAddOns(20, [])).toEqual({ subTotal: 20, couponBase: 20, addOnsTotal: 0 });
  });

  it("a percent coupon only reaches the coupon base (spec example: $28 → $25.50)", () => {
    const { subTotal, couponBase } = bookingTotalsWithAddOns(20, lines);
    const discount = couponDiscount({ discountType: "percent", discountValue: 10 }, couponBase);
    expect(discount).toBe(2.5);
    expect(subTotal - discount).toBe(25.5);
  });

  it("a fixed coupon is capped at the coupon base, never eating excluded add-ons", () => {
    const { subTotal, couponBase } = bookingTotalsWithAddOns(2, [
      { amount: 1, couponApplicable: true },
      { amount: 6, couponApplicable: false },
    ]);
    const discount = couponDiscount({ discountType: "fixed", discountValue: 10 }, couponBase);
    expect(discount).toBe(3);
    expect(subTotal - discount).toBe(6);
  });
});

describe("couponBaseOfBooking", () => {
  it("is the saved subtotal less the add-ons a coupon may not discount", () => {
    expect(
      couponBaseOfBooking(28, [
        { amount: 5, couponApplicable: true },
        { amount: 3, couponApplicable: false },
      ]),
    ).toBe(25);
  });
});

describe("bookingPriceBreakdown", () => {
  const coach = { amount: 20, couponApplicable: true };
  const water = { amount: 2, couponApplicable: false };

  it("splits the discount by size over the court and coupon-applicable add-ons", () => {
    // court 40, Coach 20 (applicable), Water 2 (not), 10% of 60 = 6
    expect(bookingPriceBreakdown(40, [coach, water], 6)).toEqual({
      bookingAmount: 40,
      addOnsAmount: 22,
      subTotal: 62,
      discountTotal: 6,
      bookingDiscount: 4,
      addOnsDiscount: 2,
      bookingTotal: 36,
      addOnsTotal: 20,
      total: 56,
    });
  });

  it("no promo: no discount, totals equal the amounts", () => {
    expect(bookingPriceBreakdown(40, [coach, water], 0)).toMatchObject({
      bookingDiscount: 0,
      addOnsDiscount: 0,
      bookingTotal: 40,
      addOnsTotal: 22,
      total: 62,
    });
  });

  it("no add-ons: the whole discount goes to the court", () => {
    expect(bookingPriceBreakdown(40, [], 4)).toMatchObject({
      addOnsAmount: 0,
      bookingDiscount: 4,
      addOnsDiscount: 0,
      bookingTotal: 36,
      addOnsTotal: 0,
      total: 36,
    });
  });

  it("only non-applicable add-ons: they get no discount", () => {
    expect(bookingPriceBreakdown(40, [water], 4)).toMatchObject({
      bookingDiscount: 4,
      addOnsDiscount: 0,
      addOnsTotal: 2,
      total: 38,
    });
  });

  it("rounding: the add-ons take the rest, so the shares add up exactly", () => {
    // court 10, add-on 20 (applicable), discount 1: 1 × 10/30 = 0.333…
    const b = bookingPriceBreakdown(10, [{ amount: 20, couponApplicable: true }], 1);
    expect(b).toMatchObject({ bookingDiscount: 0.33, addOnsDiscount: 0.67, bookingTotal: 9.67, addOnsTotal: 19.33, total: 29 });
  });
});
