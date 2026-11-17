# Customer Booking Modification (Mini App) — Design

**Date:** 2026-09-26
**Status:** Approved in chat, awaiting written-spec review

## Goal

A customer can change a booking they made in the Telegram Mini App — date,
start time, duration, or court — up to 2 hours before it starts, at most twice
per booking. If the new booking costs more they pay the difference (credit
first, the rest by ABA KHQR); if it costs less the difference is refunded as
credit.

## Decisions (user, 2026-09-26)

| Question | Decision |
|---|---|
| 2-hour rule | Allowed until 2 h before the **original** start (same as cancelling); inside that, locked |
| What can change | Date & start time, duration, court (same branch & court type) |
| Limit | Max **2** modifications per booking, shown as "0/2" (matches ARCHITECTURE.md) |
| Pay more | Credit first, the rest by ABA KHQR; the change applies once paid |
| Promo | Keep the **same discount amount** (capped at the new subtotal) — no coupon re-check |
| Which bookings | **Mini App bookings only** (`createdBy = null`), status `confirmed` |
| Notify | Telegram **"BOOKING UPDATED"** after a change is applied, with the paid/refunded difference |
| Approach | **A — apply once paid; credit if the new slot was taken meanwhile** |

Out of scope: pricing mode / number of people; admin screens for
modifications; modifying staff/phone bookings, pending or past bookings.

## Current state (verified)

- No modification support; no `modification_count` column.
- Payments carry `purpose` (`"topup" | "booking"`) and `settlePayment`
  branches on it; `claimableStatesFor` gives `pending`/`expired` for both.
- Customer credit: `debitCustomerCreditTx`, `refundCustomerCreditTx`
  (`lib/core/customers.ts`); cancellations already refund to credit.
- 2-hour rule: `CUSTOMER_CANCELLATION_WINDOW_HOURS = 2` with
  `bookingSlotStartsAt` (venue wall clock → instant).
- Mini App booking picker: `book/book-client.tsx`, availability from
  `GET /api/customer/availability`; ABA sheet via `useAbaPopupCheckout`;
  status poll `GET /api/customer/payments/[tranId]` → `settlePayment`.

## Data model (migration)

- `Booking.modificationCount Int @default(0)` (`modification_count`).
- New `BookingModification` (`booking_modifications`):
  `id`, `bookingId`, `customerId`, `courtId` (new), `slotDate` (new, date),
  `hours` (Json: new sorted "HH:MM" half-hour marks), `oldTotal`,
  `newSubTotal`, `newDiscountTotal`, `newTotal`, `difference`
  (newTotal − oldTotal, signed), `creditApplied`, `bankDue`,
  `paymentId?` (the ABA payment for `bankDue`), `status`
  (`pending | applied | credited | failed`), `reason?`, `createdAt`,
  `appliedAt?`. The history of every change.
- Payments gain a third `purpose`: `"modification"` (+ `claimableStatesFor`
  → `pending`/`expired`, like the others).

## Pricing

`newSubTotal` = the new session at **current** rates (same slot pricing as a
new booking, for the booking's pricing mode / people count / rate tier).
`newDiscountTotal = min(original discountTotal, newSubTotal)`.
`newTotal = newSubTotal − newDiscountTotal`. `difference = newTotal −
booking.total`. All in whole cents.

## Rules (enforced on the server, re-checked when applied)

A modification is allowed only when the booking:
1. belongs to the customer and was made in the Mini App (`createdBy = null`);
2. is `confirmed`;
3. starts ≥ 2 h from now (original start; `bookingSlotStartsAt`);
4. has `modificationCount < 2`;
5. and the new session is valid: same branch & court type, court active and
   open at those hours, slots free (the booking's own current slots count as
   free), not in the past, and actually different from the current one.

No second modification may be started while one is `pending` for the booking.

## Flow

### Quote — `POST /api/customer/bookings/[id]/modify/quote`
Body `{ courtId, date, hours }` → `{ newTotal, oldTotal, difference,
creditApplied, bankDue, modificationsLeft }` (credit = min(balance,
difference) when difference > 0). Read-only.

### Confirm — `POST /api/customer/bookings/[id]/modify`
Same body (+ `paymentOption`). Re-judges everything, then:

| Difference | What happens |
|---|---|
| ≤ 0 | One transaction: replace slots, update court/prices, `modificationCount + 1`, refund `|difference|` to credit (action "Booking modification refund"), record `applied`. |
| > 0, credit covers it | One transaction: debit credit, replace slots, update, `+1`, record `applied`. |
| > 0, credit short | Record `pending` + a `modification` Payment for `bankDue` + ABA checkout (sheet). Nothing else changes yet. |

Response: `{ status: "applied", booking }` or
`{ status: "pending", payment: { tranId, expiresAt } }`.

### Apply on payment — `settlePayment`, purpose `"modification"`
After the payment claim (the existing claim-winner rule), one transaction:
lock/re-read the booking; if it is still `confirmed` and the new slots are
free → debit `creditApplied`, delete old slots, insert new ones (the unique
slot index is the final guard), update court/prices, `+1`, mark `applied`.
Otherwise (slot taken, booking cancelled, cap reached meanwhile) → refund the
ABA amount to credit, mark `credited` with a reason; the original booking is
unchanged and no credit is debited. Returns `settledAs: "modification"` or
`"credit"` so the Mini App shows the right result.

An unpaid modification simply stays `pending`/expires with its payment; the
original booking was never touched.

### Telegram
After `applied` (any path): "🔄 BOOKING UPDATED" message in the confirmation
template with the new date/time/court/duration/price, plus
"Paid difference: $X" or "Refunded to credit: $X". Best-effort, never
throws (as `notifyBookingConfirmed`).

## Mini App UI

- My Bookings card (Mini App, confirmed): **Modify (n/2)** beside Cancel.
  Disabled with a reason when inside 2 h ("Changes close 2 hours before")
  or at 2/2.
- Modify screen: the booking picker (date → start → duration → court)
  prefilled with the current session; own slots shown free. A summary:
  current total, new total, difference, and "Pay $X (credit $Y + KHQR $Z)" or
  "Refund $X to credit". **Confirm change**.
- Pay-more: ABA sheet (existing hook) → waiting state → result screen:
  "Booking updated" or "That time was taken — $X refunded to credit".
  Refund / credit-only: straight to "Booking updated".

## Testing

- Rules: each refusal (not Mini App, not confirmed, < 2 h, 2/2, same
  session, slot taken, other branch/type, pending modification exists).
- Pricing: cheaper/pricier/equal; discount kept and capped; cents.
- Apply paths: refund credit; credit-covers; pending + ABA; settlement
  applies (slots swapped, count +1, credit debited); settlement credits when
  the slot was taken (no debit, booking unchanged); claim loser does nothing.
- Routes: quote/confirm auth + validation; poll result for a modification.
- UI helpers: modify eligibility/reason, summary numbers.
- Telegram: BOOKING UPDATED template (paid / refunded lines).

## Risks

- Approach A: a slot can be taken during the minutes of an ABA payment; the
  customer then gets credit, not the change (same as today's credited new
  booking).
- Current rates are used for the new session; a rate change since the
  original booking shows in the difference.
- Migration on production data: additive only (new column default 0, new
  table).
