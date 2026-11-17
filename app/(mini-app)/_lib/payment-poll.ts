import { CustomerFetchError } from "./api";

/**
 * Whether a poll's error is a definitive, server-authored verdict — as
 * opposed to a transient failure that must keep polling.
 *
 * The poll route (app/api/customer/payments/[tranId]/route.ts) maps exactly
 * one thing to a real 500: a thrown `PaymentError`, which today only ever
 * carries status 500 (settlePayment's missing-creditsGranted guard). Every
 * other failure on that path — PayWay's own check-transaction endpoint
 * blipping mid-poll (`PaywayError`, code "transport"), or anything else that
 * isn't a `PaymentError` — is caught by the route and answered as 503, a
 * fixed literal body, specifically so it lands outside this function and the
 * poll keeps going. A bare network failure (no response at all — a dropped
 * connection) throws something other than `CustomerFetchError`, with no
 * `status` at all, and must keep polling too.
 *
 * Lives here rather than beside either caller: both the top-up confirming
 * card (_components/topup-confirming.tsx) and the booking wizard
 * (book/book-client.tsx) poll the same route and owe it the same reading,
 * and it is a pure function the test suite can pin without rendering
 * anything (this repo's vitest runs a "node" environment with no jsdom).
 */
export function isDefinitivePollFailure(e: unknown): e is CustomerFetchError {
  return e instanceof CustomerFetchError && e.status === 500;
}

/** How often a booking's confirming screen (new booking or change) polls its
 *  ABA payment. The webhook (app/api/payments/aba/callback) is the primary
 *  settlement path; this is the one that works while the customer is still
 *  looking at the screen, and the only one that works against local PayWay
 *  sandboxes that can't reach localhost. Shared so both flows keep one pace. */
export const POLL_INTERVAL_MS = 3000;

/** How long the confirming screen keeps polling after a poll first reads
 *  `expired`, before it stops waiting and resolves.
 *
 *  `expired` is still not a terminal status (`isTerminalBookingPaymentStatus`
 *  in book/book-client.tsx) — the payment stays claimable and the push-back webhook can settle
 *  it whether or not this screen is open. What is bounded here is the WAIT.
 *  By the time a poll reads `expired`, `expireStaleBookingHolds`
 *  (lib/core/payments.ts) has already marked the booking failed and deleted
 *  its `BookingSlot` rows, so the court is gone and no amount of further
 *  waiting can give it back. Spinning forever under "no need to do anything"
 *  told the customer to wait for something that could never arrive.
 *
 *  The window exists only to catch a payment that settles within seconds of
 *  the cutoff, so it can be shown here rather than left for the customer to
 *  discover in their balance. It must stay comfortably longer than
 *  `POLL_INTERVAL_MS` (pinned by a test) or it would resolve on the very poll
 *  that first saw `expired`, making the grace meaningless. Same principle as
 *  `RESUMABLE_BOOKING_PAYMENT_MAX_AGE_MINUTES`: not holding someone hostage
 *  in the UI, never abandoning the money. */
export const EXPIRED_GRACE_MS = 60_000;

/**
 * Whether a confirming screen (booking or top-up) has waited long enough on an `expired`
 * payment and should resolve.
 *
 * `expiredAtMs` is when a poll FIRST read `expired`, or null if none has —
 * null is never exhausted, however long the screen has been open, because the
 * grace is measured from the expiry and not from the checkout opening.
 *
 * Pure and exported so it can be pinned by a test: this repo's vitest runs a
 * node environment with no jsdom and React components are not unit-tested, so
 * the only way a UI rule gets a test is to not live in the JSX.
 */
export function hasExhaustedExpiredGrace(
  expiredAtMs: number | null,
  nowMs: number,
): boolean {
  if (expiredAtMs === null) return false;
  // Subtraction rather than a `nowMs >= expiredAtMs + GRACE` comparison so a
  // device clock correcting itself backwards mid-checkout reads as negative
  // elapsed time — not yet exhausted — instead of resolving the screen early.
  return nowMs - expiredAtMs >= EXPIRED_GRACE_MS;
}

/** A checkout's time left as "m:ss" (2026-09-29) — the countdown on the
 *  confirming screen and the "Payment in progress" offer. Null once the
 *  checkout has closed (or with no expiry), so callers can say what happens
 *  next instead of showing "0:00" or a negative time. Rounded up, so "0:01"
 *  is the last second shown and it never reads 0:00 while still payable. */
export function formatTimeLeft(
  expiresAtMs: number | null,
  nowMs: number,
): string | null {
  if (expiresAtMs == null) return null;
  const left = Math.ceil((expiresAtMs - nowMs) / 1000);
  if (left <= 0) return null;
  const minutes = Math.floor(left / 60);
  return `${minutes}:${String(left % 60).padStart(2, "0")}`;
}

/**
 * Whether a booking or change checkout has closed, so its confirming screen
 * should stop and show "couldn't confirm" (2026-09-29): a poll read `expired`,
 * or the countdown reached 0:00. `status` is null when the poll itself failed
 * (a blip) — then only the clock can say. An unknown expiry never closes on
 * the clock; the server's `expired` still does.
 *
 * No extra grace (user, 2026-09-29) — the payment stays claimable server-side,
 * so one that lands late still arrives as credit.
 */
export function isCheckoutClosed(
  status: string | null,
  expiresAtMs: number | null | undefined,
  nowMs: number,
): boolean {
  if (status === "expired") return true;
  return expiresAtMs != null && nowMs >= expiresAtMs;
}

/** Whether a failed /abandon (the customer closed ABA's popup) is worth
 *  sending again. Closing the popup expires the booking at once (2026-10-07),
 *  so a dropped request or a server-side failure is retried rather than left
 *  for the hold to run out. A 4xx is the server's final answer (no such
 *  payment, not this customer's) — the same request would fail the same way. */
export function shouldRetryAbandon(e: unknown): boolean {
  if (e instanceof CustomerFetchError) return e.status >= 500;
  return true;
}

/** Wait before /abandon retry number `attempt` (0-based): 1s, doubling,
 *  capped at 10s. */
export function abandonRetryDelayMs(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 10_000);
}
