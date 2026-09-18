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
