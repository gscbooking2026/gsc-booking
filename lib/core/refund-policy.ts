/**
 * What a cancellation owes the customer back, as credit.
 *
 * Pure on purpose: `cancelBooking` decides this inside a transaction it can't
 * easily be tested through, so the policy itself lives here where it can be.
 *
 * Per ARCHITECTURE.md a refund is *always* issued as credit, never back to the
 * original payment method — there is no ABA refund call to make, ever, just a
 * ledger entry, even for a booking that was paid via ABA PayWay.
 *
 * A booking is paid from exactly one of two sources, and this function is
 * told about both because `cancelBooking` can't always tell which one applies
 * without asking twice:
 *
 *  - the credits path debits the ledger in the same transaction as the
 *    booking insert, so a negative `credit_history_logs` row is proof of
 *    payment;
 *  - the ABA path (phase 2) writes no ledger row at all (by design —
 *    ARCHITECTURE.md line 102, "does not touch the credit ledger") — its
 *    proof of payment is a `confirmed` `Payment` row instead.
 *
 * Both are summed here (each defensively validated before counting) and
 * capped at the booking total, so a booking that somehow carries evidence of
 * both is still refunded at most once, never twice.
 *
 * @param total the booking's current total
 * @param creditPaymentAmount the amount of the credit debit taken when the
 *   booking was made (negative, as the ledger records it), or `null` if the
 *   booking never debited credit at all
 * @param confirmedPaymentAmount the amount of a `confirmed` ABA `Payment` row
 *   for the booking (positive), or `null` if there isn't one
 */
export function refundAmountForCancellation(
  total: number,
  creditPaymentAmount: number | null,
  confirmedPaymentAmount: number | null,
): number {
  // A credit debit is only proof of payment when it's genuinely a debit
  // (negative) — a row recorded with the wrong sign is a data problem, not a
  // second payment to refund against.
  const creditPaid =
    creditPaymentAmount != null && creditPaymentAmount < 0 ? -creditPaymentAmount : 0;
  // Likewise a confirmed Payment amount only counts when it's genuinely
  // positive — money actually taken, not a zero or malformed row.
  const abaPaid =
    confirmedPaymentAmount != null && confirmedPaymentAmount > 0 ? confirmedPaymentAmount : 0;
  const paidAmount = creditPaid + abaPaid;

  // Nothing was paid through either source, so there is nothing to give back.
  // Today this is the staff walk-in settled in cash at the desk: cancelling
  // frees the court, and the cash refund is settled in person.
  if (paidAmount <= 0) return 0;

  // The customer gets their booking total back. That equals what was paid in
  // every ordinary case, but `updateBooking` re-prices and rewrites `total`
  // without touching the original debit/payment, so the two can drift after a
  // staff price edit. Capping at what was actually taken keeps a rise from
  // minting the difference. All three values come from Decimal(8,2) columns,
  // so they are already whole cents and need no rounding.
  return Math.min(total, paidAmount);
}
