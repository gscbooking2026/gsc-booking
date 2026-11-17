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
 * A booking is paid from two sources, and a split booking routinely carries
 * BOTH — that is the ordinary shape of the feature, not an anomaly. Summing
 * them is the point of this function:
 *
 *  - the credits half debits the ledger, so a negative `credit_history_logs`
 *    row is proof of that part of the payment. For a credits-only booking it
 *    is written in the same transaction as the booking insert; for a split
 *    booking it is written at settlement, in the transaction that confirms
 *    the booking when the bank half lands (`settlePayment`);
 *  - the bank half writes no ledger row at all (by design —
 *    ARCHITECTURE.md line 102, "does not touch the credit ledger") — its
 *    proof of payment is a `confirmed` `Payment` row instead.
 *
 * A $24 booking paid with $15 of credit and $9 through ABA is told about
 * `-15` and `9`, and owes the customer $24 — both halves back, as credit.
 * Do NOT "simplify" this into an either/or: reading one source and ignoring
 * the other silently halves the refund on every split booking. The two are
 * summed (each defensively validated before counting) and capped at the
 * booking total, so the sum can never pay out more than the booking cost —
 * which is what protects against double-counting, not a mutual exclusion
 * that does not exist.
 *
 * @param total the booking's current total
 * Credit already given back for the booking (a cheaper change's difference,
 * an earlier cancel's refund before staff reopened it) arrives netted into
 * `creditPaymentAmount`: when the net is positive it is subtracted from the
 * bank half, so the refund is what is still paid — never more.
 *
 * @param creditPaymentAmount the signed net of the booking's credit ledger
 *   rows (debits negative, credits back positive), or `null` if the booking
 *   has no ledger row at all
 * @param confirmedPaymentAmount the amount of a `confirmed` ABA `Payment` row
 *   for the booking (positive), or `null` if there isn't one
 */
export function refundAmountForCancellation(
  total: number,
  creditPaymentAmount: number | null,
  confirmedPaymentAmount: number | null,
): number {
  // A net debit (negative) is credit that paid; a net credit (positive) is
  // money already given back, which comes off what the bank half paid.
  const ledgerNet = creditPaymentAmount ?? 0;
  // A confirmed Payment amount only counts when it's genuinely positive —
  // money actually taken, not a zero or malformed row.
  const abaPaid =
    confirmedPaymentAmount != null && confirmedPaymentAmount > 0 ? confirmedPaymentAmount : 0;
  const paidAmount = Math.round((abaPaid - ledgerNet) * 100) / 100;

  // Nothing was paid through either source, so there is nothing to give back
  // — e.g. a "Pay later" booking. Staff counter payments (cash / KHQR at the
  // desk) are passed in with the bank half since 2026-10-06 (see
  // `cancelRefundAmountTx`).
  if (paidAmount <= 0) return 0;

  // The customer gets their booking total back. That equals what was paid in
  // every ordinary case, but `updateBooking` re-prices and rewrites `total`
  // without touching the original debit/payment, so the two can drift after a
  // staff price edit. Capping at what was actually taken keeps a rise from
  // minting the difference. paidAmount is rounded to whole cents above (it
  // nets several Decimal(8,2) rows).
  return Math.min(total, paidAmount);
}
