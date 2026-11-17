# Split Payment at Booking (Promo → Credits → Bank) — Design

**Date:** 2026-09-17
**Status:** Awaiting review
**Branch:** `feature/aba-payway-integration`

## Context

Today the payment step of the booking wizard asks the customer to pick **one**
method. `app/(mini-app)/book/book-client.tsx` renders two radio cards — Credits
and KHQR/Bank — and disables Confirm when Credits is selected and the balance
is short (`book-client.tsx:1519`). The backend mirrors that either/or:
`createCustomerBooking(input, customerId, { paymentMethod })` takes one of
`"credits" | "aba"` and routes to a full credit debit or a full ABA checkout
(`lib/core/bookings.ts:382`).

The result is a dead end that customers hit constantly: a $24 booking with
$15 of credit offers no way to use the $15. They must either top up first or
pay the whole thing again by card, leaving the balance stranded.

This design replaces the choice with a waterfall:

1. a promo code reduces the total,
2. credits cover as much of the remainder as they can,
3. the bank covers whatever is still owed.

The customer picks nothing. There is one breakdown and one button.

### Starting state, and what is already shaped for this

Two pieces of the codebase were built for split payment and never used:

- **`BookingPaymentAllocation`** (`prisma/schema.prisma:616`) — booking ×
  payment method × coupon × amount × status. A grep for
  `bookingPaymentAllocation` across the repo returns **zero** hits. It has
  always been dead.
- **`refundAmountForCancellation`** (`lib/core/refund-policy.ts:33`) already
  **sums** a credit debit and a confirmed ABA payment and caps the total, with
  a comment anticipating "a booking that somehow carries evidence of both".
  Cancellation refunds for split payments work as-is, with no change.

Also relevant: `debitCustomerCreditTx` (`lib/core/customers.ts:129`) debits
through a conditional `updateMany` guarded by `creditBalance: { gte: amount }`,
which is exactly the compare-and-set primitive step 3 of the settlement needs.
Note it **throws** `Error("Insufficient credit balance.")` when the guard
matches nothing rather than returning a count — settlement must catch that
rather than test a return value.

## Scope

**In:**

- Server-side computation of the waterfall (the single source of truth for all
  three numbers).
- Partial credit spend recorded as `BookingPaymentAllocation` rows.
- Credits debited **at ABA settlement**, not at booking creation.
- The rebuilt payment step: no method radios, one breakdown, one CTA.
- The receipt and the resume/confirming screen showing both halves.
- `docs/DESIGN.md` updated — its booking-flow and Processing sections are
  already stale (see Documentation below).

**Out:**

- Choosing how much credit to spend. Credits always apply in full, up to the
  amount owed. Rejected during brainstorming as a decision customers do not
  want at checkout.
- Opting out of credits. Same.
- Any change to top-up, to cancellation refunds, or to the staff/admin side.
- Reserving or holding credit balance as a first-class ledger concept (see
  Alternatives).

## The waterfall

One function, server-side, used by both the quote endpoint and booking
creation so the two can never disagree:

```
subTotal        court hours × rate                    (existing)
discountTotal   from the coupon, capped at subTotal   (existing)
total           subTotal − discountTotal              (existing)

creditApplied   min(customer.creditBalance, total)    NEW
bankDue         total − creditApplied                 NEW
```

All values are whole cents from `Decimal(8,2)` columns. `creditApplied` is
computed from the balance read **inside the booking transaction**, never from
the balance the client last saw.

### The three cases that fall out of it

| Case | `creditApplied` | `bankDue` | Behaviour |
|---|---|---|---|
| Credits cover everything | `total` | `0` | Today's credits path exactly: debit and confirm in one transaction. No `Payment` row, no ABA. |
| Credits cover part | `0 < x < total` | `> 0` | Hold the court, record allocations `pending`, open an ABA checkout **for `bankDue` only**. |
| No credits | `0` | `total` | Today's ABA path exactly. |

The `$0` total case (a coupon covering the whole booking) keeps its current
special handling in `bookings.ts:283` — it routes to the credits path and
debits `$0`, because PayWay rejects an `amount: "0.00"` checkout.

## When credits are debited — the load-bearing decision

**Credits are debited only when the ABA half settles, in the same
transaction that confirms the booking.**

Booking creation writes the *intent*: `BookingPaymentAllocation` rows with
`status: "pending"` — one for the credit portion, one for the bank portion.
The customer's balance is untouched. `settlePayment` then does, in one
transaction (`lib/core/payments.ts:527`, extending the existing branch):

1. claim the booking (`updateMany` where `status: "pending"` — the existing
   TOCTOU-safe claim),
2. debit the credit portion via `debitCustomerCreditTx`,
3. flip both allocations to `confirmed`.

If ABA never completes, the hold lapses, the court is released, the
allocations stay `pending`, and **the balance was never touched**. There is
nothing to compensate and nothing to reconcile.

### The concurrency case, and why it resolves cleanly

Two bookings started at once can each plan to spend the same $15.

Both hold courts; both record `pending` allocations. At settlement,
`debitCustomerCreditTx`'s `gte` guard matches nothing for the second debit and
it **throws** rather than overdrawing. Settlement catches that and handles it
with the behaviour this file already established for a lapsed hold
(`payments.ts:553`): the booking is **not** confirmed, and the ABA money the
customer paid is credited to their balance instead
(`topUpCustomerCreditTx`, action `"Booking payment credited — credit balance
spent elsewhere"`). They end up with their money back as credit and no
booking, which is the venue's existing refund posture — never a half-paid
booking, never a court given away for less than it cost.

This is a rare race, and it fails toward the customer being whole.

## Data model

No schema change. `BookingPaymentAllocation` is used as designed:

| Column | Credit row | Bank row |
|---|---|---|
| `bookingId` | the booking | the booking |
| `paymentMethodId` | the credits method | the ABA/KHQR method |
| `couponId` | the applied coupon, or null | null |
| `amount` | `creditApplied` | `bankDue` |
| `status` | `pending` → `confirmed` | `pending` → `confirmed` |
| `isActive` | `true` | `true` |

**Rows are written for the split case only** — when `creditApplied > 0` **and**
`bankDue > 0`. The other two paths already carry their own proof and gain
nothing from a second record: a credits-only booking is evidenced by its
`CreditHistoryLog` debit, a pure-ABA booking by its `Payment` row. Allocations
exist here to record an *intent to spend credits that has not happened yet*,
which is a state only the split case has.

`Payment.amount` for a split booking is **`bankDue`, not `total`**. This
matters: `refundAmountForCancellation` sums the credit debit and the confirmed
payment, so `creditApplied + bankDue = total` refunds exactly the total. Were
`Payment.amount` set to `total`, a cancellation would refund more than was
taken.

## API

`POST /api/customer/bookings` stops taking `paymentMethod` from the client.
The server computes the waterfall and decides.

`paymentOption` (`abapay_khqr_deeplink`) is still sent on every booking
request, because the client cannot know in advance whether a checkout will be
needed — the balance is only read server-side. The server uses it when
`bankDue > 0` and ignores it otherwise. It stays validated as today: required
to be a known option when present, never trusted for anything but the checkout
type.

**Response, credits cover everything** (unchanged shape):

```json
{ "booking": { "id": "101", "no": "GSC-0001" } }
```

**Response, a bank remainder is owed:**

```json
{
  "booking": { "id": "101", "no": "GSC-0001" },
  "payment": { "tranId": "GSC-260917-ABCD1234", "expiresAt": "…" },
  "breakdown": { "total": 24.00, "creditApplied": 15.00, "bankDue": 9.00 }
}
```

`breakdown` is returned so the confirming screen and receipt can state what
actually happened rather than recomputing it. The client's own arithmetic stays
**display only** — if the server's `creditApplied` differs from what the client
showed (balance changed between screens), the server's numbers win and the
screen re-renders from them.

The coupon quote endpoint (`/api/customer/coupons/apply`) gains the same
`creditApplied` / `bankDue` fields, from the same function, so applying a promo
updates all three lines in one round trip.

## UI

### Payment step

The two radio cards are deleted. The step becomes the promo field, one
breakdown, and the CTA:

```
┌ PAYMENT ────────────────────────────┐
│  [ promo code        ] [ APPLY ]    │
│                                     │
│  Court fee                  $24.00  │
│  Promo (SAVE10)             −$2.40  │
│  Credits applied           −$15.00  │
│  ─────────────────────────────────  │
│  Pay with ABA                $6.60  │
│                                     │
│  [       CONFIRM BOOKING       ]    │
└─────────────────────────────────────┘
```

Row rules, all driven by the numbers and not by a mode flag:

- **Promo** renders only when a code is applied (today's behaviour).
- **Credits applied** renders only when `creditApplied > 0`, with the existing
  helper-text treatment beneath it: `$X.XX left after`.
- **Pay with ABA** renders only when `bankDue > 0`. When it is `0` the total
  row reads `Paid with credits` and the CTA confirms instantly.
- The CTA is disabled only while submitting. The "insufficient credits"
  disabled state disappears entirely — there is no longer such a thing.

Per DESIGN.md's `summary-card` / `.summary-row` pattern, with the total row
keeping its gradient-adjacent bold treatment. No new component vocabulary.

### Confirming screen

Unchanged in structure. Its copy gains the split when there is one, so the
customer knows the credits are not gone yet:

> Finish paying **$6.60** in the ABA checkout. Your $15.00 of credits are
> applied when it completes.

### Receipt

The paid-via line becomes two lines when the booking split, reusing the
existing summary rows: `Credits −$15.00` and `ABA $6.60`.

## Error handling

| Situation | Behaviour |
|---|---|
| Balance changed between the payment step and Confirm | Server recomputes; response carries the real `breakdown`; screen re-renders from it. No error. |
| Promo rejected at Confirm (last use taken) | Today's behaviour — drop the promo, show the real price (`book-client.tsx:733`). |
| ABA expires or fails | Hold lapses, court released, allocations stay `pending`, balance untouched. |
| ABA settles but the hold lapsed | Existing path: customer credited for `bankDue`. Credits never debited, so nothing to give back. |
| ABA settles but credits were spent elsewhere | Booking not confirmed; customer credited for `bankDue` (see Concurrency). |
| Cancellation of a settled split booking | No change. `refundAmountForCancellation` already sums both. |

## Testing

TDD throughout, against the existing vitest suites.

**The waterfall function** — pure, so it carries the edge cases directly:
balance above / equal to / below total; `$0` total; a balance of `0`; cent
rounding (`total` 0.01 with balance 0.005 never materialises, but a balance
larger than the total must clamp to the total, not go negative).

**`createCustomerBooking`** — credits-cover-everything still debits and
confirms with no `Payment` row; a partial split writes two allocations, holds
the court, and creates a `Payment` for **`bankDue`**; no allocations are
written on the pure-ABA path; the balance is **not** debited on any split.

**`settlePayment`** — a split booking debits credits, confirms, and flips both
allocations in one transaction; an insufficient balance at settlement confirms
nothing and credits the customer instead; the existing lapsed-hold and top-up
paths are unaffected.

**`refundAmountForCancellation`** — a split booking refunds exactly `total`,
not `total + creditApplied`.

**API route** — `paymentMethod` from the client is ignored; `breakdown` is
returned whenever `bankDue > 0`.

The Mini App component itself stays untested by unit tests, as everywhere else
in this repo (vitest runs a `node` environment with no jsdom); any pure
decision extracted from it gets a test, following
`isDefinitivePollFailure`'s precedent.

## Documentation

`docs/DESIGN.md` needs two edits, one of which is a pre-existing debt this
work should not step over:

1. **Booking flow, step 3** (line 99) describes the two payment-method radio
   cards. It gets rewritten for the waterfall.
2. **"Processing (KHQR only)"** (line 103) is **already wrong** — it describes
   the embedded full-page iframe and the "Open ABA app to pay" overlay, both
   of which were removed when the checkout moved out of the WebView. It
   currently documents a screen that no longer exists.

## Alternatives considered

**Debit credits at booking creation and refund on failure.** Simpler to read,
but every failure path becomes a compensating refund, and a crash between the
debit and the checkout strands the customer's money with no booking against it.
Rejected.

**A first-class reservation on the credit ledger.** Correct under concurrency
by construction, rather than resolving it at settlement. Rejected as
disproportionate: it introduces a new state to every balance read in the
system to solve a race that already fails safely.

**Letting the customer choose the credit amount.** Rejected during
brainstorming — a decision customers do not want at checkout, and it adds
validation and rounding edges across the whole flow.

**Keeping a "don't use my credits" toggle.** Rejected; the waterfall was
chosen deliberately over it.

## Open questions

None blocking. One worth watching in testing: whether PayWay enforces a
**minimum transaction amount** above `$0.01`. If it does, a remainder below
that minimum would be rejected at checkout, and the waterfall needs a rule for
it (most likely: let credits absorb the whole total when the remainder would
fall below the minimum). The `$0.00` case is already handled; anything above it
is unverified against the sandbox.
