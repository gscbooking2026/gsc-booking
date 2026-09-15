/**
 * What a cancellation owes the customer back, as credit.
 *
 * Pure on purpose: `cancelBooking` decides this inside a transaction it can't
 * easily be tested through, so the policy itself lives here where it can be.
 *
 * Per ARCHITECTURE.md a refund is *always* issued as credit, never back to the
 * original payment method — there is no ABA refund call to make, ever, just a
 * ledger entry.
 *
 * @param total the booking's current total
 * @param creditPaymentAmount the amount of the credit debit taken when the
 *   booking was made (negative, as the ledger records it), or `null` if the
 *   booking never debited credit at all
 */
export function refundAmountForCancellation(
  total: number,
  creditPaymentAmount: number | null,
): number {
  // Nothing was paid from credit, so there is nothing to give back. Today this
  // is the staff walk-in settled in cash at the desk: cancelling frees the
  // court, and the cash refund is settled in person. ARCHITECTURE.md line 104
  // reads wider than this ("holds for both credit-path and direct-payment
  // bookings") but was written before any payment path existed; refunding a
  // booking that never debited anything would mint credit out of nothing.
  // When the ABA path lands, its bookings must record what they paid — a
  // Payment row or a ledger entry — so they qualify here deliberately rather
  // than by accident.
  if (creditPaymentAmount === null || creditPaymentAmount >= 0) return 0;

  // The customer gets their booking total back. That equals the debit in every
  // ordinary case, but `updateBooking` re-prices and rewrites `total` without
  // touching the original debit, so the two can drift after a staff price
  // edit. Capping at what was actually taken keeps a rise from minting the
  // difference. Both values come from Decimal(8,2) columns, so they are
  // already whole cents and need no rounding.
  return Math.min(total, -creditPaymentAmount);
}
