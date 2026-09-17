/** Totals land in Decimal(8,2) columns, so any amount that gets written or
 *  compared has to be resolved to whole cents first. Lives in its own module
 *  because both `bookings.ts` and `payment-split.ts` need it and neither may
 *  import the other. */
export function roundToCents(amount: number): number {
  return Math.round(amount * 100) / 100;
}
