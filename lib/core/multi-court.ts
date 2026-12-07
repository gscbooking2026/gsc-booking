import { roundToCents } from "./money";

/** Splits a checkout's discount across its bookings by each one's coupon base.
 *  Every share but the last is rounded to cents; the last takes what is left,
 *  so the shares always add up to the discount. */
export function splitDiscount(discount: number, bases: number[]): number[] {
  const sum = bases.reduce((a, b) => a + b, 0);
  if (discount === 0 || sum === 0) return bases.map(() => 0);
  // The remainder goes to the last booking that has a base: a zero-base
  // booking stays at 0 and can never end up with a negative share.
  const last = bases.map((b) => b > 0).lastIndexOf(true);
  const shares: number[] = [];
  let left = discount;
  bases.forEach((base, i) => {
    // Rounding up earlier shares can't take more than what is still left.
    const share =
      i === last || base <= 0
        ? 0
        : Math.min(roundToCents((discount * base) / sum), roundToCents(left));
    shares.push(share);
    left = roundToCents(left - share);
  });
  shares[last] = roundToCents(left);
  return shares;
}
