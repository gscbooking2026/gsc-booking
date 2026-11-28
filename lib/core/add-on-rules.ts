/**
 * Add-on pricing (2026-11-18) — pure, so the rules are unit-tested without a
 * database. An add-on is priced per booking (price × quantity) or per hour
 * (price × quantity × the booking's hours, which follow its duration). A coupon only
 * discounts the court plus the add-ons marked `couponApplicable`; the rest are
 * always charged in full.
 */

import type { ImageTarget } from "@/lib/storage-images";

export const MAX_ADD_ON_QUANTITY = 10;

/** Where add-on images live (2026-11-21): the public `add-ons` bucket. */
export const ADD_ON_IMAGE_TARGET = { bucket: "add-ons", folder: "images" } as const satisfies ImageTarget;

export const ADD_ON_PRICE_UNITS = ["booking", "hour"] as const;
export type AddOnPriceUnit = (typeof ADD_ON_PRICE_UNITS)[number];

/** What the client sends: which add-on, how many. Never a price. */
export type AddOnPick = { addOnId: string; quantity: number };

/** An add-on as the branch offers it right now. */
export type AvailableAddOn = {
  id: bigint;
  name: string;
  price: number;
  couponApplicable: boolean;
  priceUnit: AddOnPriceUnit;
};

/** One priced line, as written to `booking_add_ons`. */
export type AddOnLine = {
  addOnId: bigint;
  name: string;
  price: number;
  quantity: number;
  amount: number;
  couponApplicable: boolean;
  priceUnit: AddOnPriceUnit;
  /** Booking hours charged; null for a per-booking line. */
  hours: number | null;
};

function toCents(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** A booking's length in hours: every `hours` entry is a 30-minute slot. */
export function bookingHoursOf(slotCount: number): number {
  return slotCount / 2;
}

/** What one line costs: price × qty, and × hours when charged per hour. */
export function addOnAmount(
  price: number,
  quantity: number,
  priceUnit: string,
  bookingHours: number,
): number {
  return toCents(price * quantity * (priceUnit === "hour" ? bookingHours : 1));
}

/**
 * Re-prices booked lines for a new booking length (staff edit, Mini App
 * Modify): per-hour lines keep their booked price and quantity but follow the
 * new hours; per-booking lines are left exactly as booked.
 */
export function repriceAddOnLines<
  L extends Pick<AddOnLine, "price" | "quantity" | "priceUnit" | "amount" | "hours">,
>(lines: L[], bookingHours: number): L[] {
  return lines.map((l) =>
    l.priceUnit === "hour"
      ? {
          ...l,
          hours: bookingHours,
          amount: addOnAmount(l.price, l.quantity, "hour", bookingHours),
        }
      : l,
  );
}

/**
 * Prices the picks against what the branch offers. Refuses an add-on the
 * branch doesn't offer (unknown, inactive, deleted, other branch), a repeated
 * add-on, or a quantity outside 1–MAX_ADD_ON_QUANTITY. `reason` is shown to
 * the customer or staff as-is. `bookingHours` prices the per-hour ones.
 */
export function buildAddOnLines(
  picks: AddOnPick[],
  available: AvailableAddOn[],
  bookingHours: number,
): { ok: true; lines: AddOnLine[] } | { ok: false; reason: string } {
  const byId = new Map(available.map((a) => [a.id.toString(), a]));
  const seen = new Set<string>();
  const lines: AddOnLine[] = [];
  for (const pick of picks) {
    const addOn = byId.get(pick.addOnId);
    if (!addOn) {
      return { ok: false, reason: "An add-on you picked isn't available any more." };
    }
    if (seen.has(pick.addOnId)) {
      return { ok: false, reason: `${addOn.name} was added twice.` };
    }
    seen.add(pick.addOnId);
    if (
      !Number.isInteger(pick.quantity) ||
      pick.quantity < 1 ||
      pick.quantity > MAX_ADD_ON_QUANTITY
    ) {
      return {
        ok: false,
        reason: `Quantity for ${addOn.name} must be 1–${MAX_ADD_ON_QUANTITY}.`,
      };
    }
    lines.push({
      addOnId: addOn.id,
      name: addOn.name,
      price: addOn.price,
      quantity: pick.quantity,
      amount: addOnAmount(addOn.price, pick.quantity, addOn.priceUnit, bookingHours),
      couponApplicable: addOn.couponApplicable,
      priceUnit: addOn.priceUnit,
      hours: addOn.priceUnit === "hour" ? bookingHours : null,
    });
  }
  return { ok: true, lines };
}

/**
 * The booking's money before the coupon: `subTotal` is court + every add-on;
 * `couponBase` is court + only the add-ons a coupon may discount — the amount
 * handed to `couponDiscount`/`applyCoupon` in place of the subtotal.
 */
export function bookingTotalsWithAddOns(
  courtSubTotal: number,
  lines: Pick<AddOnLine, "amount" | "couponApplicable">[],
): { subTotal: number; couponBase: number; addOnsTotal: number } {
  let addOnsTotal = 0;
  let eligible = 0;
  for (const line of lines) {
    addOnsTotal += Number(line.amount);
    if (line.couponApplicable) eligible += Number(line.amount);
  }
  return {
    subTotal: toCents(courtSubTotal + addOnsTotal),
    couponBase: toCents(courtSubTotal + eligible),
    addOnsTotal: toCents(addOnsTotal),
  };
}

/**
 * Every price column the booking stores (2026-11-26), from the court amount,
 * the add-on lines and the discount already worked out on the coupon base
 * (court + coupon-applicable add-ons). The discount is shared by size between
 * the court and the applicable add-ons; the add-ons take the rest so the two
 * shares always add up to `discountTotal` exactly. Each row goes
 * amount − discount = total (see the Booking model in schema.prisma).
 */
export function bookingPriceBreakdown(
  bookingAmount: number,
  lines: Pick<AddOnLine, "amount" | "couponApplicable">[],
  discountTotal: number,
) {
  const { subTotal, couponBase, addOnsTotal: addOnsAmount } = bookingTotalsWithAddOns(bookingAmount, lines);
  const bookingDiscount =
    discountTotal > 0 && couponBase > 0 ? toCents((discountTotal * bookingAmount) / couponBase) : 0;
  const addOnsDiscount = toCents(discountTotal - bookingDiscount);
  return {
    bookingAmount: toCents(bookingAmount),
    addOnsAmount,
    subTotal,
    discountTotal: toCents(discountTotal),
    bookingDiscount,
    addOnsDiscount,
    bookingTotal: toCents(bookingAmount - bookingDiscount),
    addOnsTotal: toCents(addOnsAmount - addOnsDiscount),
    total: toCents(subTotal - discountTotal),
  };
}

/** For a booking already saved: the coupon base is its subtotal less the
 *  add-ons a coupon may not discount. */
export function couponBaseOfBooking(
  subTotal: number,
  lines: Pick<AddOnLine, "amount" | "couponApplicable">[],
): number {
  const excluded = lines
    .filter((l) => !l.couponApplicable)
    .reduce((sum, l) => sum + Number(l.amount), 0);
  return toCents(subTotal - excluded);
}
