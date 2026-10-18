import { roundToCents } from "./money";

/**
 * How a booking's total is divided between the customer's credit balance and
 * the bank (or the counter, for a staff walk-in).
 *
 * Credit pays the WHOLE total or none of it (client rule, 2026-10-02). A
 * balance that covers the amount left after the voucher pays it all
 * ("Voucher + Credit"); one that falls short is left untouched and the bank
 * takes the full amount ("Voucher + Pay") — never $10 of credit plus $5 by
 * ABA or cash. The same rule holds in the Mini App and at the counter;
 * Modify booking is separate and still spends credit first.
 *
 * The whole payment model in one function, deliberately: the quote endpoints,
 * booking creation and the API response all read their numbers from here, so
 * they can never disagree about what a customer owes. `bankDue` of 0 is the
 * signal that no checkout should be opened at all, which also keeps a $0
 * total (a coupon covering the booking) away from PayWay, which rejects an
 * `amount` of "0.00". PayWay accepts any amount from $0.01 (measured against
 * the sandbox, 2026-09-17), so there is no minimum rule here.
 *
 * Compared in whole cents. Both inputs are guarded against non-finite values
 * (NaN, +/-Infinity), treated as 0: `NaN > 0` and `NaN === 0` are both
 * `false`, so a caller gating on `bankDue` would otherwise treat a NaN split
 * as "nothing owed" and give the court away for free rather than throwing.
 */
export function creditAllOrNothing(
  total: number,
  creditBalance: number,
): { creditApplied: number; bankDue: number } {
  const owed = roundToCents(Number.isFinite(total) ? Math.max(0, total) : 0);
  const available = roundToCents(
    Number.isFinite(creditBalance) ? Math.max(0, creditBalance) : 0,
  );

  if (owed > 0 && available >= owed) return { creditApplied: owed, bankDue: 0 };
  return { creditApplied: 0, bankDue: owed };
}

/** How the customer chose to pay on the Mini App's payment step. */
export type PayWith = "credits" | "khqr";

/**
 * `creditAllOrNothing`, with the customer's own pick on top (2026-10-05):
 *
 * - `"khqr"` — credit is never touched, even a balance that would cover it;
 *   the bank takes the whole amount.
 * - `"credits"` — credit must cover the whole amount. A short balance gives
 *   `null`, never a split: the caller refuses (the server) or never sends it
 *   (the Mini App blocks the pick with a toast).
 * - absent — the automatic rule, for callers that don't ask.
 */
export function splitForPayWith(
  total: number,
  creditBalance: number,
  payWith: PayWith | undefined,
): { creditApplied: number; bankDue: number } | null {
  if (payWith === "khqr") return creditAllOrNothing(total, 0);
  const split = creditAllOrNothing(total, creditBalance);
  if (payWith === "credits" && split.bankDue > 0) return null;
  return split;
}
