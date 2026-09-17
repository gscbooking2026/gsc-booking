import { roundToCents } from "./money";

/**
 * How a booking's total is divided between the customer's credit balance and
 * the bank.
 *
 * The whole payment model in one function, deliberately: the quote endpoint,
 * booking creation and the API response all read their numbers from here, so
 * the three can never disagree about what a customer owes. Pure, so every
 * edge below is pinned by a test rather than discovered in production.
 *
 * Credits always apply in full, up to the amount owed — the customer makes no
 * choice (see the spec's Alternatives). `bankDue` of 0 is the signal that no
 * checkout should be opened at all, which also keeps a $0 total (a coupon
 * covering the booking) away from PayWay, which rejects an `amount` of
 * "0.00".
 */
export function splitPayment(
  total: number,
  creditBalance: number,
): { creditApplied: number; bankDue: number } {
  const owed = Math.max(0, total);
  const available = Math.max(0, creditBalance);

  const creditApplied = roundToCents(Math.min(available, owed));
  // Subtracted from the rounded figure, not the raw one, so the two halves
  // always sum back to the total in whole cents.
  const bankDue = roundToCents(owed - creditApplied);

  return { creditApplied, bankDue };
}
