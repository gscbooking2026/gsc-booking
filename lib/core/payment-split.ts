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
 *
 * PayWay's minimum transaction amount — the spec's one open question — was
 * measured against the sandbox on 2026-09-17 and needs no rule here. A
 * `createTransaction` for `amount: "0.01"` on `abapay_khqr_deeplink` (the
 * `ABA_PAYMENT_OPTION` the Mini App actually sends) was ACCEPTED:
 * `{"status":{"code":"00","message":"Success!"}}`, with a QR payload carrying
 * `54040.01` and a `checkTransaction` read-back of
 * `{"total_amount":0.01,"payment_status":"PENDING"}`. `$0.03` was accepted the
 * same way. So there is deliberately NO "let credits absorb the whole total
 * when the remainder is under a minimum" rule: a one-cent remainder opens a
 * one-cent checkout and PayWay takes it. Do not add a minimum constant on
 * suspicion — re-measure first. The only amount PayWay refuses is `0.00`,
 * which `bankDue === 0` already keeps away from the gateway entirely.
 *
 * Both inputs are guarded against non-finite values (NaN, +/-Infinity),
 * treated as 0. Unreachable through today's callers — `creditBalance` comes
 * off a non-nullable Decimal column — but the failure mode if it ever weren't
 * is silent and expensive: `NaN > 0` and `NaN === 0` are both `false`, so a
 * caller gating on `bankDue` would treat a NaN split as "nothing owed,
 * nothing to hold, nothing to debit" and give the court away for free rather
 * than throwing.
 */
export function splitPayment(
  total: number,
  creditBalance: number,
): { creditApplied: number; bankDue: number } {
  const owed = Number.isFinite(total) ? Math.max(0, total) : 0;
  const available = Number.isFinite(creditBalance) ? Math.max(0, creditBalance) : 0;

  const creditApplied = roundToCents(Math.min(available, owed));
  // Subtracted from the rounded figure, not the raw one, so the two halves
  // always sum back to the total in whole cents.
  const bankDue = roundToCents(owed - creditApplied);

  return { creditApplied, bankDue };
}

export type CreditSpendRefusal =
  | "not-positive"
  | "too-precise"
  | "exceeds-balance"
  | "exceeds-total";

/**
 * How much of a customer's credit a staff walk-in spends.
 *
 * With no `requested` amount this is exactly `splitPayment` — spend whatever
 * the balance covers. With one (staff typed an amount in the drawer,
 * 2026-09-25) it spends exactly that, provided it is a positive whole-cent
 * amount no larger than the balance or the total; the rest is collected at
 * the counter. Refusals are reasons, not messages, so the caller words them.
 * Compared in cents, so float noise (0.1 + 0.2) never refuses a valid amount.
 */
export function resolveCreditSpend(
  total: number,
  creditBalance: number,
  requested: number | null | undefined,
):
  | { ok: true; creditApplied: number; bankDue: number }
  | { ok: false; reason: CreditSpendRefusal } {
  if (requested == null) return { ok: true, ...splitPayment(total, creditBalance) };

  if (!Number.isFinite(requested) || requested <= 0) {
    return { ok: false, reason: "not-positive" };
  }
  const cents = requested * 100;
  if (Math.abs(cents - Math.round(cents)) > 1e-6) {
    return { ok: false, reason: "too-precise" };
  }
  const requestedCents = Math.round(cents);
  const balanceCents = Number.isFinite(creditBalance)
    ? Math.round(Math.max(0, creditBalance) * 100)
    : 0;
  const totalCents = Number.isFinite(total) ? Math.round(Math.max(0, total) * 100) : 0;
  if (requestedCents > balanceCents) return { ok: false, reason: "exceeds-balance" };
  if (requestedCents > totalCents) return { ok: false, reason: "exceeds-total" };

  return { ok: true, ...splitPayment(total, requestedCents / 100) };
}
