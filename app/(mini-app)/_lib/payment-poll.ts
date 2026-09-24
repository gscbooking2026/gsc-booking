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

/** How long the confirming screen keeps polling after a poll first reads
 *  `expired`, before it stops waiting and resolves.
 *
 *  `expired` is still not a terminal status (`isTerminalBookingPaymentStatus`
 *  in book/book-client.tsx) — the payment stays claimable and the push-back webhook can settle
 *  it whether or not this screen is open. What is bounded here is the WAIT.
 *  By the time a poll reads `expired`, `expireStaleBookingHolds`
 *  (lib/core/payments.ts) has already marked the booking expired and deleted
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
