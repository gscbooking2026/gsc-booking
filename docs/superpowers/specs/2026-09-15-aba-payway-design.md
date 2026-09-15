# ABA PayWay Integration — Design

**Date:** 2026-09-15
**Status:** Approved, ready for implementation planning
**Branch:** `feature/aba-payway-integration`

## Context

ARCHITECTURE.md scopes ABA PayWay + KHQR as the Week 5–6 deliverable and commits
to a hard cutover from the prototype's manual flow (customer pays via a static
ABA link, uploads a screenshot, staff approve in a queue). Two entry points sit
stubbed in the Mini App today waiting on it:

- `app/(mini-app)/_components/balance-card.tsx:21` — the **Top up** button fires a
  toast: *"In-app top-up is coming with ABA PayWay — for now, top up at the front desk."*
- `app/(mini-app)/book/book-client.tsx:975` — the **KHQR / Bank** payment option is
  rendered but disabled; the file's own header comment says *"credits-only payment
  (KHQR/ABA has no backend yet)"*.

`vt-api-payway` — a separate NestJS product in this workspace — carries a working
PayWay integration (`src/lib/payment/payway/payway.service.ts` and
`src/api/b2c/real-value/checkout/`). It is **reference only**. This design ports the
protocol handling natively into `gsc-booking` (Next.js route handlers + Prisma);
nothing calls vt-api-payway at runtime.

Sandbox merchant credentials are in hand, so the round trip is testable during build.

### Starting state

`CreditPackage` exists and is admin-manageable, but nothing can buy one.

More significantly: **no code in this repo writes `Payment` rows.** A grep for
`.payment.create` / `.payment.update` / `.paymentAllocation.create` returns nothing.
The table has always been empty, which means `lib/core/reports.ts:94`'s customer-payment
report currently reads an empty table and renders nothing. This work is the first thing
to populate `payments` — that report starts returning real data as a side effect, with
no change to the report itself.

## Scope

**Phase 1 (this pass):** schema migration, the PayWay client, the settlement core, and
credit top-up wired end to end.

**Phase 2 (designed here, built next):** direct booking payment on the same
infrastructure.

Both phases share one client and one settlement function; phase 2 adds a second caller,
not a second integration.

## Approach: webhook-authoritative + client poll

Rejected alternatives:

- **Poll-only** (no public endpoint) — simplest to secure, but a customer who closes
  Telegram after paying gets no credits until they reopen the app. Money taken, nothing
  delivered, one support ticket per occurrence.
- **Webhook-only** — one writer, trivially idempotent, but a delayed webhook strands the
  customer on a spinner with no recovery, and sandbox testing needs a public tunnel from
  day one.

**Chosen:** both paths, converging on one idempotent settlement function. It is the only
option with two independent recovery paths for money that has already left the customer's
account, and the poll path needs no inbound connectivity — so sandbox testing works from
localhost today, before any tunnel or deployed URL exists.

The cost is that idempotency must be genuinely correct rather than incidentally correct.
§4 is that guarantee.

## 1. File layout

Follows ARCHITECTURE.md's standing rule — shared logic lives once in `lib/core`, routes
differ only in auth.

| File | Role |
|---|---|
| `lib/payments/payway.ts` | Pure ABA protocol client. Hash, `createTransaction`, `checkTransaction`, `getTransactionDetail`, `mapStatusCode`. No Prisma import, no `next/*` import. |
| `lib/core/payments.ts` | DB lifecycle — `createTopupPayment`, `settlePayment`, `expireStalePayments`. The file ARCHITECTURE.md line 150 already names. |
| `app/api/customer/topup/route.ts` | `POST` — start a top-up. Auth: `requireCustomer`. |
| `app/api/customer/payments/[tranId]/route.ts` | `GET` — poll status. Auth: `requireCustomer`, plus an ownership check. |
| `app/api/payments/aba/callback/route.ts` | `POST` — ABA push-back. **Public**, no customer session. |

The callback deliberately sits outside `/api/customer/` — ABA has no Telegram session and
sends no `x-mini-app-request` header, so `requireCustomer` would reject it. Putting it
under a different prefix keeps that asymmetry visible rather than making it look like a
customer route with a hole in it.

## 2. Schema migration

`Payment` today cannot hold a top-up — its `bookingId` is required — and has nowhere to
record ABA's reference.

```prisma
model Payment {
  bookingId       BigInt?   @map("booking_id")        // was required → nullable
  creditPackageId BigInt?   @map("credit_package_id") // top-up only: which bundle
  creditsGranted  Decimal?  @map("credits_granted") @db.Decimal(8, 2) // top-up only: snapshot
  tranId          String    @unique @map("tran_id") @db.VarChar(20)
  abaApv          String?   @map("aba_apv")
  abaStatusCode   Int?      @map("aba_status_code")
  attributes      Json?
  expiresAt       DateTime? @map("expires_at")
}
```

- `bookingId` nullable — a top-up buys credits, not a court.
- `creditPackageId` — which bundle was bought. For reporting and support ("what did they
  buy?"), **not** the source of truth for how many credits to grant.
- `creditsGranted` — the credits figure snapshotted from the package at checkout. Settlement
  grants *this*, never `creditPackage.credits` re-read at settlement time. `CreditPackage`
  is admin-editable at any moment, so a package edited between a customer paying and the
  webhook landing would otherwise grant an amount the customer never agreed to buy — in
  either direction. The same reasoning `Booking.locked_price` already applies to court
  rates (ARCHITECTURE.md line 92): money in flight is priced when it is agreed, not when
  it settles.
- `tranId` — **our** reference, sent to ABA as its `tran_id` and echoed back on every
  callback and status check. Unique.
- `abaApv` — ABA's approval code, only present on success.
- `attributes` — the `transaction-detail` snapshot captured at settlement, mirroring what
  the reference stores. Audit trail for disputes.
- `expiresAt` — when the PayWay transaction lifetime lapses.

`purpose` already exists on the model and is written nowhere; it becomes `"topup" | "booking"`.
`status` becomes `pending | confirmed | failed | expired`.

**Deviation from TODOS.md.** The open TODO *"ABA PayWay webhook idempotency"* asks for a
unique constraint on `aba_transaction_ref`, catching a duplicate webhook as a constraint
violation on insert. That shape does not fit this design: `tran_id` is generated by us at
checkout and is unique from birth, so a retried webhook finds the *same existing row*
rather than colliding on insert. There is no second insert to reject. Real dedupe has to
come from the settlement guard in §4, which is strictly stronger — it also covers the
webhook-versus-poll race, which a unique constraint would not catch at all. Note this on
the TODO when closing it.

## 3. `lib/payments/payway.ts`

A direct port of the reference's protocol handling, with NestJS DI, the `PaymentHelper`
base class, and the winston logger dropped. Pure functions over `fetch` + `FormData`.

Endpoints (`POST`, multipart form-data, relative to `ABA_PAYWAY_BASE_URL`):
`purchase`, `check-transaction-2`, `transaction-detail`.

Hashing is HMAC-SHA512 over concatenated fields, base64-encoded. **Field order is part of
the protocol** — PayWay recomputes the same concatenation server-side and rejects a
mismatch, so the order in `buildCreateTransactionHash` must be preserved exactly as the
reference has it:

```
req_time + merchant_id + tran_id + amount + items + ctid + firstname + lastname +
email + phone + type + payment_option + return_url + cancel_url +
continue_success_url + return_deeplink + currency + custom_fields +
return_params + lifetime
```

For `check-transaction-2` and `transaction-detail` it is simply `req_time + merchant_id + tran_id`.

**Hash the exact strings you send.** The reference builds the hash from its request
*object* and then hands the same object to `FormData`, relying on both stringifying
identically — which holds only by luck, and stops holding the first time a number is
formatted for display (`5` vs `5.00`) on one side but not the other. A one-character
difference is a rejected transaction with an opaque "wrong hash" code. So: build the
outgoing fields once as a `Record<string, string>`, hash *that record's* values, and post
*that same record*. The two can then never drift.

Node 20+ / Next 16 supply `fetch`, `FormData` and `node:crypto` natively — no `axios`,
`form-data` or `dayjs` dependency is added. (This repo has no `dayjs`; it uses `date-fns`.
`req_time` is hand-formatted from UTC getters, which sidesteps bug 3 entirely rather than
depending on a format string being right.)

### Four reference bugs not to port

1. **`payway.service.ts:143`** — `case 7` (Cancelled) has no `break` and falls through to
   `default`, so a cancelled transaction reports `'Error'` instead of cancelled.
2. **Same switch** — no `case 1` (Created), so a freshly-created transaction also reports
   `'Error'`. `mapStatusCode` must handle all documented codes: `0` Approved, `1` Created,
   `2` Pending, `3` Declined, `4` Refunded, `5` Wrong Hash, `6` Not Found, `7` Cancelled,
   `11` Server error.
3. **`payway.service.ts:50`** — `req_time` is formatted `'YYYYMMDDHms'`. In dayjs, `H`,
   `m` and `s` are **unpadded**, so 09:05:03 renders `20260915953` — a variable-length
   string, not PayWay's documented `YYYYMMDDHHmmss`. Use `'YYYYMMDDHHmmss'`.
4. **`checkout.controller.ts:33`** — `push-back` is unauthenticated with no hash
   verification of any kind. See §5.

### Configuration

The reference carries two full credential sets (`PAYMENT_PAYWAY_*` and
`PROD_PAYMENT_PAYWAY_*`) and selects between them at runtime by reading a
`ABA_PAYWAY_PRODUCTION_ENV` row from the database on **every** request.

GSC deploys per environment, so one credential set per deployment is both simpler and
safer — it removes the class of failure where a mis-set database row points production
traffic at sandbox, or worse, sandbox traffic at production:

```
ABA_PAYWAY_BASE_URL
ABA_PAYWAY_MERCHANT_ID
ABA_PAYWAY_API_KEY
ABA_PAYWAY_RETURN_URL              # our callback URL; base64-encoded when sent
ABA_PAYWAY_CONTINUE_SUCCESS_URL
```

Add to `.env.example` with the same commentary style the existing Telegram keys use.
`ABA_PAYWAY_API_KEY` is the HMAC secret — never logged, never sent to the client.

## 4. Settlement and idempotency

`settlePayment(tranId)` is the **only** function that moves money. Both the webhook and
the poll call it. Nothing else may write `Payment.status` or a top-up ledger row.

### It never trusts its input

The callback body supplies exactly one thing: the `tran_id`. Status, amount and approval
code always come from an outbound `checkTransaction` call to ABA. A forged callback that
somehow passed signature verification still cannot credit anyone — ABA itself has to
return approved.

This costs one extra outbound call per settlement. Accepted deliberately: the alternative
is trusting an attacker-reachable HTTP body about whether money arrived.

### The concurrency guard

Webhook and poll can arrive simultaneously. A read-then-write (`if status === "pending"`,
then update) is a time-of-check/time-of-use race that double-credits under exactly the
conditions this design creates.

The fix reuses the conditional-update pattern already established in
`lib/core/customers.ts:129` for credit debits — claim the row and the transition in one
atomic statement, and let the database decide the winner:

```ts
const claimed = await tx.payment.updateMany({
  where: { id: payment.id, status: { in: claimableStates } },  // ← only an unsettled row matches
  data: { status: "confirmed", abaApv, abaStatusCode, attributes },
});
if (claimed.count === 0) return { settled: false, reason: "already-settled" };

// Only the winner of that update reaches here. The granted amount is
// payment.creditsGranted — snapshotted at checkout, never re-read from the
// CreditPackage now, which an admin may have edited in the meantime.
await topUpCustomerCreditTx(tx, payment.customerId, Number(payment.creditsGranted), {
  action: "Top-up via ABA",
  paymentId: payment.id,
});
```

`claimableStates` is `["pending", "expired"]` for **both** purposes. The set is always
narrow enough that `confirmed` and `failed` are excluded, which is what makes the statement
a claim rather than a blind overwrite.

**Amended during Phase 2.** This originally read `["pending"]` for a booking, on the
reasoning that an expired booking's slots are gone so its payment must not settle. That was
wrong in a way that would have stranded money: refusing to claim the *payment* leaves an
approved charge with no court **and** no credit. The confirm-vs-credit decision belongs one
level down, on the **booking** claim (§7), not on the payment's claimable set.

Exactly one caller wins the `updateMany`; exactly one ledger row is written. Both
statements run in the same Prisma transaction, so they commit or roll back together —
the balance can never move without its ledger row, or vice versa.

A duplicate webhook delivery hits `claimed.count === 0` and returns 200 OK having done
nothing, which is what ABA needs to stop retrying.

### Five rules the implementation review added — Phase 2 inherits these

Written after code review found one Critical and seven Important defects in the first
draft of this section. Every one of them was a defect in the *spec*, faithfully
transcribed into code. The booking path in §7 will reuse this same function, so these
rules bind it too.

**1. Nothing decorative may gate the money path.** The first draft wrote ABA's
`transaction-detail` snapshot into the claim's `data` as `attributes: detail as never`.
`getTransactionDetail` returns JS `null` whenever PayWay's reply lacks a `data` key, and
Prisma rejects plain `null` for a nullable Json column — the `as never` cast is precisely
what let it compile. The result: ABA approves, the amount agrees, and then the claim
*throws* and rolls back. Customer paid, got nothing, generic 500. The detail fetch gets
its own try/catch, proceeds with `null` on failure, and the key is **omitted** rather than
nulled. An audit field is never allowed to decide whether money moves.

**2. A lost claim must report the row's real status, never a hardcoded one.** `count === 0`
does not mean "someone else confirmed it." A payment declined, then retried successfully on
the same `tran_id`, leaves the row `failed` while a second caller's claim finds nothing to
claim — and reporting `"confirmed"` there tells the customer's poll to stop retrying on
money that was never credited. Re-read inside the transaction and report what is actually
there.

**3. Guard every nullable Decimal before arithmetic.** `Number(null)` is `0`, not `NaN`, so
a null `creditsGranted` silently writes a zero-credit ledger row and confirms the payment.
The amount guard (§`amountsAgree`) existed from the first draft; the credits had none. Both
need one.

**4. Terminal states require positive evidence.** `failed` is not in any claimable set, so
marking a row `failed` is irreversible — it makes that money permanently unsettleable. Mark
it only on proof that ABA rejected the request: a parsed JSON body with an explicit non-OK
`status.code`, signalled by `PaywayError.definitive`. Every ambiguous failure — dropped
connection, non-JSON gateway page, any 5xx — leaves the row `pending`, which expires into
the claimable `expired` state. Getting this wrong in the safe direction costs a 15-minute
delay; getting it wrong in the other direction costs the customer their money. Note that
an HTML gateway-timeout page is exactly the case where ABA is most likely to have processed
the purchase anyway.

**5. The money-path branches are testable without a database.** The first draft scoped
automated tests to pure functions on the grounds that the rest "needs a real DB" — which
conflates needing a database with needing mocks. `lib/core/customers.test.ts` disproves it
with a hand-rolled `fakeTx` standing in for `Prisma.TransactionClient`. At minimum, assert:
no ledger write when the claim is lost; `topUpCustomerCreditTx` never called for a booking;
a non-approved status never reaching the transaction; an amount mismatch returning before
the detail fetch; and the claim's `where` clause actually restricting on the claimable set.
Verify such tests by mutation — a test that still passes when you break the thing it names
is not testing that thing.

### One new helper in `lib/core/customers.ts`

`topUpCustomerCreditTx` — the mirror of the existing `refundCustomerCreditTx`, differing
only in the ledger `action` it writes and in taking a `paymentId` rather than a
`bookingId`.

`refundCustomerCreditTx` would function correctly here, but labelling every top-up as a
refund in `credit_history_logs` would make the customer-credit report misreport the
business. The ledger is append-only and is the source of truth; its `action` values have
to mean what they say.

## 5. Callback security

TODOS.md's *"ABA PayWay webhook signature verification"* item is satisfied here. Two
independent layers, both required:

1. **Signature verification** on the callback itself, against `ABA_PAYWAY_API_KEY`, using
   `timingSafeEqual` — the same primitive `lib/auth/customer-auth.ts:verifyInitData`
   already uses for Telegram initData. Reject non-matching requests with 400 and no
   further processing.

   **The exact hash formula must be read off a real sandbox callback, not guessed.** The
   reference verifies nothing, so it documents nothing about the push-back payload's
   shape, and PayWay's push-back format has varied across their API versions. The
   implementation task therefore captures and logs one genuine sandbox callback *first*,
   then implements verification against the fields actually observed. Writing a plausible
   formula from memory would produce an integration that rejects every real callback, or
   worse, one that "verifies" a hash nobody computes.

   This sequencing is safe precisely because of layer 2: settlement never trusts the
   callback anyway, so the poll path can carry the flow while the formula is being
   confirmed.
2. **Independent re-check with ABA** before any money moves (§4).

The reference implements only the second. That is a defensible mitigation on its own —
without a valid transaction at ABA a forged callback achieves nothing — but it leaves an
unauthenticated, attacker-reachable endpoint that performs outbound calls and database
reads on demand. Verification first makes the cheap rejection cheap.

The callback returns 200 OK for anything it successfully processed *including a
duplicate*, and non-2xx only for a signature failure or an unexpected error, so ABA's
retry behaviour stays meaningful.

## 6. Phase 1 — credit top-up

1. Customer taps **Top up**, picks a `CreditPackage`.
2. `POST /api/customer/topup` → `createTopupPayment`:
   - resolve the package, snapshot `price` and `credits`
   - insert `Payment { purpose: "topup", status: "pending", tranId, expiresAt, creditPackageId }`
   - call PayWay `purchase`
   - return `{ tranId, qrUrl, deeplink, expiresAt }`
3. Mini App renders the KHQR image, or opens the ABA app via deeplink.
4. **Webhook:** `POST /api/payments/aba/callback` → verify → `settlePayment`.
5. **Poll:** `GET /api/customer/payments/[tranId]` → `settlePayment` → return current
   status. The UI advances on `confirmed`.

### Transaction reference format

`GSC-<yymmdd>-<8 chars base36>` — e.g. `GSC-260915-K3F9QX2M`, 19 characters. **Top-ups and
booking payments share the one prefix**, so `generateTranId()` takes no prefix argument;
`TRAN_ID_PREFIX` in `payway.ts` is the single place it is defined.

That is safe because the prefix is decorative: nothing in the codebase branches on it, and
a payment's kind comes from `Payment.purpose`, never from parsing this string. The
trade-off is that a top-up and a booking payment are no longer distinguishable at a
glance in a log or in ABA's merchant dashboard — `purpose` is the authoritative answer,
and the admin payments report joins it.

PayWay's 20-character `tran_id` cap is the binding constraint, with one character of
headroom: a 4-character prefix would still fit at exactly 20, a 5-character one would not,
and a tran_id PayWay truncates breaks every later lookup for that payment. The anchored
regex in `payway.test.ts` pins the exact shape so a too-long prefix fails there rather
than in production.

Note that booking *numbers* (`GSC-0042`, from `BOOKING_NO_PREFIX`) share the same venue
prefix. The two series are different shapes and different columns, but staff will see both
starting `GSC-`.

A random suffix rather than the `withBookingNo` read-highest-then-retry series used for
bookings: a payment reference has no reason to be a human-readable sequence (staff see
`Payment.uuid` and the booking number), and randomness removes the collision-retry loop
entirely rather than handling it.

### Payment options

`abapay_khqr` (QR to scan — desktop Telegram) and `abapay_khqr_deeplink` (opens the ABA
app — mobile Telegram). `cards` is supported by the client but not exposed in phase 1.

### UI

Replaces the toast at `balance-card.tsx:21` with a package picker and a payment sheet.
The booking screen's existing "confirming your payment" treatment
(`book-client.tsx:521-556`) is the pattern to follow for the pending state.

## 7. Phase 2 — direct booking payment

Same client, same `settlePayment`. `createBookingPayment` writes
`Payment { purpose: "booking", bookingId }` against a booking created `status: "pending"`
with the existing `holdExpiresAt`. Settlement flips the booking to `confirmed` and writes
**no ledger row** — per ARCHITECTURE.md line 102, a direct payment creates a `payments`
row and does not touch the credit ledger.

**Considered and rejected:** treating an ABA booking payment as "top up, then instantly
debit," which would leave credits as the single settlement path and reuse the entire
existing booking flow untouched. Materially less code. Rejected because it writes phantom
top-ups into `credit_history_logs`, making the customer-credit report describe money that
was never a credit balance. ARCHITECTURE.md line 102 already decided this; the shortcut
is recorded here only so it isn't rediscovered and adopted later.

**Phase 2 inherits §4's five rules** — they are not top-up-specific. Two bind the booking
path more tightly than the top-up path:

- Rule 2 (report the real status on a lost claim) matters *more* here. `claimableStatesFor("booking")`
  is `["pending"]` only, so an expiry landing between the guard and the claim legitimately
  fails to claim — and reporting that as `"confirmed"` would tell a customer their court is
  booked when the payment is `expired` and the slots have been released to someone else.
- Rule 4 (terminal only on proof) is how a booking payment avoids being stranded. But note
  the asymmetry: an expired *top-up* can still settle later, while an expired *booking*
  cannot, because its slots are gone. A booking payment that arrives after expiry is a
  refund conversation, and Phase 2 needs an explicit path for it rather than a silent
  refusal.

**Timing.** PayWay `lifetime: 10` minutes against the existing 15-minute `holdExpiresAt`,
so the payment window closes roughly five minutes before the slots are released. The
reference's `lifetime: 5` leaves no settlement slack. The ordering matters: a payment that
can still succeed after its slots have been handed to someone else is a double-booked
court and a refund conversation.

Unblocks the disabled KHQR/Bank option at `book-client.tsx:975`.

## 8. Error handling

- **ABA unreachable / 504 at checkout** — no `Payment` row is committed; surface a
  retryable error. The reference's habit of returning a fabricated
  `{ status: { code: '504' } }` object that callers then read as a normal response is not
  ported; failures throw.
- **Transaction expired** — `expireStalePayments` moves `pending` rows past `expiresAt`
  to `expired`. A late approval for an expired **top-up** must still settle: the customer
  paid, so they get their credits regardless of our timer. That is why `claimableStates`
  in §4 is `["pending", "expired"]`. A late approval for an expired **booking** settles too,
  but into **credit** rather than a confirmation: the slots were released when the hold
  lapsed and may already belong to someone else, so the court cannot be given — but the
  customer paid, and this venue always refunds as credit rather than to the original method
  (ARCHITECTURE.md), so no ABA refund API is ever needed. The booking is left `expired` and
  a credit ledger row is written for `Payment.amount`. **Amended during Phase 2** — this
  originally said such a payment "must not settle", which would have taken a customer's
  money and given them neither the court nor credit.
- **ABA declined / cancelled** — `status: "failed"`, no ledger row, UI offers retry.
- **Poll for a `tranId` the caller doesn't own** — 404, not 403; don't confirm existence.
- **Amount mismatch** — if ABA reports an amount differing from `Payment.amount`, refuse
  to settle, log loudly, and leave the row unclaimed for manual reconciliation. Never
  credit an amount we didn't ask for. The row stays subject to the normal expiry sweep;
  resolving it is a staff action (verify with ABA, then a manual credit adjustment via
  the existing `adjustCustomerCredit` path), not something this code retries on its own.

## 9. Testing

Matching the repo's existing altitude: `refund-policy.test.ts` and
`customer-session-token.test.ts` are pure-function vitest tests against a `node`
environment. There is no DB test harness here, and this design does not add one — so the
automated tests cover the pure logic, and the DB-and-network paths are covered by a
sandbox checklist rather than claimed as unit-tested.

**Automated (vitest):**

- `buildCreateTransactionHash` against a known vector — field order and base64 output
- `mapStatusCode` across all nine documented codes, explicitly including `1` and `7`
  (the two the reference gets wrong)
- `req_time` formatting — zero-padded, exactly 14 characters, including single-digit
  hours/minutes/seconds
- `tranId` generation — prefix, length ≤ 20, charset
- callback signature verification — valid, tampered, missing, and wrong-length inputs

**Manual sandbox checklist:**

- full happy path, credits land, balance matches ledger
- webhook-only (poll disabled) settles
- poll-only (callback URL unreachable) settles
- both racing → exactly one ledger row
- duplicate webhook delivery → 200 OK, no second credit
- declined, cancelled, and expired transactions
- amount mismatch refuses to settle

## 10. Open items

- **Reconciliation view for staff** — `attributes` holds the ABA transaction detail, but
  nothing surfaces it in the admin dashboard yet. Out of scope; note as a TODO.
- **Retiring the manual proof-upload flow** — ARCHITECTURE.md line 108 commits to a hard
  cutover with no fallback once the webhook is proven in sandbox. That cutover is a
  separate, deliberate step after phase 2, not part of this work.
- **`expireStalePayments` trigger** — called opportunistically on poll in phase 1. If
  volume ever warrants a scheduled job, that's a later change.
