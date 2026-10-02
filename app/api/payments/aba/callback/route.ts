import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { PaymentError, settlePayment } from "@/lib/core/payments";
import { hashFields, paywayConfig } from "@/lib/payments/payway";

/**
 * ABA's push-back — the first of the two settlement paths, and the one that
 * works when the customer closes Telegram straight after paying.
 *
 * Public by necessity: ABA has no session with us, and sends no
 * `x-mini-app-request` header, so this route must NOT call `requireCustomer`
 * — that would reject every real callback. Two independent layers stand in
 * front of the money instead:
 *
 *  1. the signature check below, and
 *  2. settlePayment re-asking ABA what actually happened, so even a request
 *     that passed step 1 — or skipped it entirely, forged — cannot credit
 *     anyone ABA hasn't approved. The callback body supplies only `tran_id`;
 *     every other fact settlePayment acts on comes from an outbound call to
 *     ABA, never from this request.
 *
 * Returns 200 only for outcomes a later ABA retry cannot improve on — a
 * settlement, a duplicate delivery, or a final answer from ABA. Every other
 * outcome is non-2xx, in one of five categories:
 *
 *  - 400, signature failure or a missing `tran_id` — the request itself is
 *    unusable, and a retry could legitimately differ (a corrected delivery).
 *  - 503, misconfigured server — nothing here can be verified at all.
 *  - 500, settlePayment threw. Two different causes land here, both logged
 *    with the tranId but never surfaced to ABA in the response body:
 *      - a transient failure reaching ABA (e.g. checkTransaction's transport
 *        call) — correctly non-2xx, since ABA's retry may simply succeed
 *        next time; turning this into a 200 would make ABA stop retrying a
 *        settlement that would otherwise have gone through;
 *      - a `PaymentError` — a permanent, data-integrity problem (e.g. a
 *        top-up row missing its creditsGranted snapshot) that will fail
 *        identically on every one of ABA's retries and needs a human, not
 *        another delivery. Logged distinctly so this doesn't get lost in
 *        "ABA is down" noise; still not a 200, since that would silently
 *        drop a payment that needs attention.
 *  - 500, settlePayment returned (did not throw) a "not-approved" outcome
 *    whose mapped status is `pending`, `created`, or `error` — ABA hasn't
 *    given a final answer yet, or `checkTransaction`'s response didn't parse
 *    into one. A `declined`, `cancelled` or `refunded` mapped status, by
 *    contrast, IS final and gets a 200: no retry will turn a decline into an
 *    approval. Logged distinctly from the thrown-error case above so a
 *    retryable non-approval doesn't get buried in "ABA is down" noise either.
 *
 * Runs on the Node.js runtime (the default for a Route Handler — no `edge`
 * runtime export here): `hashFields` in lib/payments/payway.ts and the
 * comparison below both use `Buffer`, which the edge runtime doesn't provide.
 */
export const runtime = "nodejs";

/**
 * UNVERIFIED. This is the brief's best guess at the field order ABA
 * concatenates for a push-back's hash — copied from the reference's intent,
 * not read off a real delivery. Nothing in this codebase has ever seen an
 * actual PayWay push-back: PayWay cannot reach localhost, there is no
 * deployed URL yet, and the sandbox credentials in .env are still empty, so
 * Steps 1-2 of the task-7 brief (deploy an observe-only route, capture a
 * real callback, read the hash formula off it) could not be carried out.
 * See .superpowers/sdd/2026-09-15-aba-payway-phase-1/task-7-report.md for
 * the record of that gap.
 *
 * Before this route goes anywhere near production traffic:
 *   1. Deploy (or tunnel) somewhere ABA's sandbox can reach.
 *   2. Point ABA_PAYWAY_RETURN_URL at it and run one sandbox payment.
 *   3. Log the raw push-back body, read off the real field names and which
 *      ones the `hash` covers, and correct this array to match.
 *
 * A wrong order here means every real callback fails signature verification
 * and gets rejected with 400. That is recoverable — the customer's poll
 * (`/api/customer/payments/[tranId]`) settles independently whenever the
 * customer reopens the top-up sheet on that top-up (see
 * `/api/customer/payments/open`, which `topup-sheet.tsx`'s resume effect
 * uses to resume one — gated on the sheet itself being open, not on the Mini
 * App merely being open, and not "on mount") — but it does nothing for a
 * customer who reopens the Mini App and never reopens the top-up sheet, nor
 * for one who never returns at all. Until this is corrected, 100% of
 * pushed-back settlements are lost to this path for such customers, and rely
 * entirely on the customer coming back to the top-up sheet.
 */
// Exported so the test suite can sign fixtures with the exact order this
// route verifies against, rather than duplicating it and risking the two
// silently drifting apart.
export const PUSH_BACK_HASH_ORDER = ["tran_id", "apv", "status"] as const;

function signatureMatches(fields: Record<string, string>, apiKey: string): boolean {
  const given = fields.hash;
  if (!given) return false;

  const expected = hashFields(fields, PUSH_BACK_HASH_ORDER, apiKey);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  // timingSafeEqual throws on a length mismatch, so check length first — the
  // same shape verifyInitData uses in lib/auth/customer-auth.ts.
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The push-back's fields, as strings. ABA was assumed to post a urlencoded
 * form, but a real delivery (2026-10-02) came back with no `tran_id` under
 * that parse — so a JSON body is read too, chosen by content type or by the
 * body itself starting with "{". Non-string JSON values (a numeric `status`,
 * an object `return_params`) are turned into strings so the hash and
 * `tran_id` handling below sees one shape either way.
 */
export function parsePushBack(
  raw: string,
  contentType: string | null,
): Record<string, string> {
  const looksJson =
    (contentType ?? "").includes("json") || raw.trimStart().startsWith("{");
  if (looksJson) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return Object.fromEntries(
          Object.entries(parsed as Record<string, unknown>).map(([k, v]) => [
            k,
            v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v),
          ]),
        );
      }
    } catch {
      // Not JSON after all — fall through to the form parse.
    }
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

export async function POST(req: Request) {
  const raw = await req.text();
  const contentType = req.headers.get("content-type");
  const fields = parsePushBack(raw, contentType);

  let apiKey: string;
  try {
    apiKey = paywayConfig().apiKey;
  } catch {
    // Misconfigured server: refuse rather than process an unverifiable
    // callback. paywayConfig()'s thrown message can name missing env vars —
    // internal detail, not something to echo back to a public caller.
    console.error("[payway] push-back received but PayWay is not configured");
    return NextResponse.json({ error: "Not configured" }, { status: 503 });
  }

  if (!signatureMatches(fields, apiKey)) {
    // Log enough to diagnose — the tranId and the fact of mismatch — and
    // nothing that could help a real attacker forge the next attempt: never
    // the API key, never the computed or expected hash.
    // Plus the body's SHAPE — content type and field names, never their
    // values — which is what PUSH_BACK_HASH_ORDER still needs confirming
    // against (see above): enough to read the real format off one delivery.
    console.warn("[payway] push-back rejected: signature mismatch", {
      tranId: fields.tran_id,
      contentType,
      fieldNames: Object.keys(fields),
      hasHash: Boolean(fields.hash),
    });
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  const tranId = fields.tran_id;
  if (!tranId) {
    return NextResponse.json({ error: "Missing tran_id" }, { status: 400 });
  }

  let result: Awaited<ReturnType<typeof settlePayment>>;
  try {
    result = await settlePayment(tranId);
  } catch (e) {
    if (e instanceof PaymentError) {
      // Permanent: this tranId will fail settlePayment identically on every
      // one of ABA's retries until a human fixes the underlying row. Logged
      // distinctly so it doesn't get buried under transient-failure noise.
      console.error(
        "[payway] push-back settlement failed permanently — needs human intervention, will keep being retried by ABA until resolved",
        { tranId, error: e.message },
      );
    } else {
      // Transient: most likely ABA itself was unreachable or errored during
      // checkTransaction. A later ABA retry may simply succeed, so this must
      // stay non-2xx rather than being swallowed into a 200.
      console.error("[payway] push-back settlement failed", {
        tranId,
        error: e instanceof Error ? e.message : e,
      });
    }
    // Fixed literal body either way — ABA is the audience here, not a
    // customer, so PaymentError.message's customer-safe guarantee doesn't
    // apply; the real detail stays in the log above.
    return NextResponse.json({ error: "Settlement failed" }, { status: 500 });
  }

  // A duplicate delivery lands on already-settled having written nothing —
  // still a 200, because retrying would not change the outcome and a
  // non-2xx here would only make ABA retry a call that can never succeed
  // differently. Same reasoning covers not-found (no Payment row for this
  // tran_id — no retry conjures one into existing) and amount-mismatch (left
  // for staff to reconcile by hand; a retry reports the same mismatched
  // total).
  //
  // not-approved is split: `declined`, `cancelled` and `refunded` are ABA's
  // final word — no retry overturns them, so 200. `pending`, `created` and
  // `error` (a missing/unparseable status code) are not final — this is
  // exactly the "a later ABA retry may simply succeed" case the docblock
  // above promises non-2xx for, so those fall through to the 500 below
  // instead, logged distinctly from the thrown-error branch.
  const finalOutcome =
    result.reason !== "not-approved" ||
    result.status === "declined" ||
    result.status === "cancelled" ||
    result.status === "refunded";

  if (!finalOutcome) {
    console.error(
      "[payway] push-back settlement not-approved but not final — ABA should retry",
      { tranId, status: result.status },
    );
    return NextResponse.json({ error: "Not yet final" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, reason: result.reason });
}
