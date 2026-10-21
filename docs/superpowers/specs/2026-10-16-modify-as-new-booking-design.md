# Modify booking = cancel + new booking (same number) — design

Date: 2026-10-16
Supersedes the "apply" part of
`2026-09-26-customer-booking-modification-design.md` (rules, pricing, quote,
ABA flow and screens there still hold unless changed below). Revives the
2026-10-02 design discarded the same day (`git stash@{0}`), with the old
booking set to **`cancelled`** instead of a new `modified` status, and a
Credit / KHQR choice for the amount due.

## Why

Accounting / receipts, and the client asked for it: a booking that was paid
must stay exactly as it was paid — slots, prices, payments. Today a change
edits the booking in place (slots swapped, totals overwritten), so the
original receipt no longer matches the row.

## Decisions (user, 2026-10-16)

| Topic | Decision |
|---|---|
| Pattern | Applying a change sets the old booking to **`cancelled`** and creates a **new booking** that references it |
| Booking number | **Unchanged** — booking No 123 modified is still No 123 |
| Old booking's payment | Stays `paid` on the old booking (KHQR), untouched |
| Rules | Unchanged: Mini App bookings only, ≥ 2 h before start, at most 2 changes per booking (the cap spans the chain) |
| Pricing | Unchanged: new total = new price − promo (fixed promo carried, percent re-worked); due = new total − old total |
| Paying more | Customer picks **Credit or KHQR**, same as a new booking: Credit only if the balance covers the whole amount due, no split |
| Paying less | Difference refunded to credit, applied at once (unchanged) |
| Mini App list | Customer sees one booking, No 123 (the new row) |
| Reports | A replaced booking is not counted as a cancellation or as another booking |
| Past changes | No backfill — changes applied before this release stay as in-place edits |

Worked example: booking A $20 − $5 promo = $15 paid by KHQR. Change to a $25
session: $25 − $5 = $20, customer pays $5 more (Credit or KHQR). A becomes
`cancelled`, its $15 KHQR payment stays `paid` on A; new booking B (No same
as A) total $20 = $15 carried from A + $5 paid now.

## Data model (one migration)

- `bookings.modified_from_id BIGINT NULL UNIQUE` → `bookings.id` (one-to-one
  self relation `modifiedFrom` / `modifiedTo`: a booking is replaced at most
  once, so a chain is a straight line).
- `bookings.no`: the unique index becomes **unique on `(no,
  modification_count)`**. Every row of a chain has a different count (0, 1,
  2), so they share the number; two fresh bookings (both count 0) still
  collide on `no`, so the `nextBookingNo` retry keeps working.
- `booking_modifications.new_booking_id BIGINT NULL` → `bookings.id`: the
  booking the change produced (null while `pending`, or when
  `credited`/`failed`). `booking_id` stays the booking the change was asked on.
- No column for the customer's Credit / KHQR pick: `credit_applied` /
  `bank_due` already record it (one of them is the whole amount due).
- Payment method seeded by the migration: code **`carried`**, name
  "Carried from earlier booking" — used only for the carry allocation below,
  never shown to the customer as a way they paid.

No new booking status. A replaced booking is recognised by
`status = 'cancelled'` **and** having a replacement (`modifiedTo` not null);
helper `isReplacedBooking(b)` in `lib/core/bookings.ts`.

## Applying a change — `applyModificationTx`

All existing checks run first and unchanged (eligibility on the old booking,
total unchanged since the quote, not overtaken, slots free excluding the old
booking's own, court active, no block). Then, in the caller's transaction:

1. **Cancel the old booking**: `updateMany where { id, status: "paid",
   modificationCount }` → `status: "cancelled"`, `cancelReason`
   stored as the text "Modified by customer", like the Mini App's other
   cancel reasons). Count 0 → "changed again in the
   meantime" (as today). Totals, payments and allocations on the old row are
   not touched.
2. **Release its slots**: delete the old booking's `booking_slots` (as any
   cancelled booking).
3. **Create the new booking**: copies `no`, `customerId`, `couponId`,
   `trainerId`, `pricingMode`, `peopleCount`, `billedPeople`,
   `paymentMethodId`, `source`, `createdBy` (null); sets `courtId`,
   `branchId` (from the new court), `rateTier`, `subTotal`, `discountTotal`,
   `total` from the modification row; `status: "paid"`,
   `modifiedFromId: old.id`, `modificationCount: old.modificationCount + 1`.
   Insert its slots from the stored session (prices as quoted).
4. **Payment allocations on the new booking** (`isActive: true`,
   `status: "confirmed"`):
   - `carried`: `min(oldTotal, newTotal)`
   - credit: the amount due, if paid with Credit
   - `khqr`: the amount due, if paid with KHQR
5. **Credit movements** point at the **new** booking:
   - pay more with Credit: debit the amount due (`MODIFICATION_DEBIT_ACTION`);
   - pay less: refund `oldTotal − newTotal` to credit
     (`MODIFICATION_REFUND_ACTION`).
6. **ABA payment** (pay more with KHQR): `payments.booking_id` is moved to the
   new booking — the difference belongs to the new receipt. The old booking's
   own payments are not touched.
7. **Coupon**: old redemption `isActive: false`; new redemption on the new
   booking with `discountAmount = newDiscountTotal`. One active redemption per
   chain, so coupon usage counts don't grow.
8. Modification row → `status: "applied"`, `appliedAt`, `newBookingId`.

Returns `{ ok: true, newBookingId }`. Refusals are unchanged (before any
write; ABA settlement still credits the amount instead).

### When it is applied

| Case | Applied |
|---|---|
| Same price | At once on confirm |
| Cheaper | At once on confirm, difference to credit |
| More, Credit picked | At once on confirm; balance short → 422, inline "Not enough credits balance" (as new booking) |
| More, KHQR picked | When the ABA payment settles. Closing the popup / timeout leaves the old booking as it is (existing /abandon and timeout behaviour) |

## Paying the amount due

- `prepareModification` no longer takes credit first. `creditApplied` /
  `bankDue` are set from `payWith`: `credits` → creditApplied = due,
  bankDue = 0; `khqr` → creditApplied = 0, bankDue = due.
- `POST /api/customer/bookings/[id]/modify` accepts `payWith`; required when
  due > 0 (422 if missing), ignored otherwise. The quote route returns the due
  amount only; the client shows the split from the pick (as new booking).
- Mini App modify summary, when due > 0: the same **Payment Method** card as
  the new-booking payment step (rows Credit / ABA KHQR, nothing preselected,
  Pay disabled until picked, inline "Not enough credits balance" under Credit
  on Pay). Same price or cheaper: no card, as today.

## Booking numbers

- `nextBookingNo` reads the latest number from bookings with
  `modifiedFromId: null` only — otherwise a replacement No 123 created after
  No 124 would make it hand out 124 again and retry forever.
- The number is shown as is everywhere (No 123 on both rows). Admin tells the
  rows apart by status and the "Replaced by change" note.
- Admin search by number returns the whole chain, current one first.

## Eligibility

Unchanged, evaluated on the **current** booking of the chain: Mini App made
(`createdBy` null), status `paid`, ≥ 2 h before its start,
`modificationCount < 2` (carried forward, so the cap spans the chain). A
replaced booking is `cancelled`, so it always fails ("Only a confirmed booking
can be changed").

## Screens and notices

- **Mini App My Bookings**: replaced bookings are not listed; real
  cancellations still are. Opening an old booking id (Telegram link, a payment
  still being polled) redirects to the current booking of its chain.
- **Mini App ticket money**: "paid with" is combined over the whole chain
  (`carried` left out), so B paid $15 KHQR on A + $5 Credit on B reads
  "Paid by KHQR + Credit".
- **Mini App modify flow**: otherwise unchanged; the done screen returns to My
  Bookings, which lists the new booking. While an ABA payment is open the
  payment is still on the old booking until it settles.
- **Admin bookings list / detail**: both rows show. The replaced row shows
  Cancelled with the note "Replaced by change" (cancel reason "Modified by
  customer"); Edit and Cancel are hidden on it.
- **Admin reopen guard**: saving a replaced booking is refused server side
  (`BookingError` 409, "This booking was replaced by a change.") — today
  saving a cancelled booking reopens it, which would double-book.
- **Admin cancel + refund of the new booking**: the refundable paid amount
  counts the `carried` allocation plus anything paid on the new booking.
- **Change history dialog**: `getBooking` collects the
  `booking_modifications` rows of every booking in the chain, so any row of
  the chain shows the full history.
- **Live courts / feed**: unaffected (cancelled rows are already dropped).
- **Telegram "BOOKING UPDATED"** and **CREDIT REFUNDED**: load the new
  booking (via `newBookingId`); footer still says "change n of 2".
- **Customer Bookings report**: replaced rows are left out entirely — not in
  Cancelled, not in the booking count.

## Out of scope

- Backfilling past in-place changes.
- Staff-side modification of walk-in bookings.
- Any change to pricing, promo rules, the 2-hour rule or the cap.

## Testing

- Apply paths (cheaper → credit refund / pay more with Credit / pay more with
  KHQR on settle / same price): old row `cancelled`, reason `modified`,
  totals and payment untouched; new row with same `no`, `modifiedFromId`,
  count + 1, correct slots and totals; allocations (carried / credit / khqr)
  sum to the new total; credit logs and ABA payment point at the new booking;
  coupon redemption moved.
- `payWith`: missing when due > 0 → 422; Credit on short balance → 422, nothing
  written; KHQR never touches credit.
- Refusals leave both bookings and credit untouched (existing cases, updated).
- Schema: `no` unique together with `modificationCount`, not alone;
  `nextBookingNo` after a change returns the next unused number.
- Second change on the new booking works; third refused; replaced row fails
  eligibility.
- Admin save of a replaced booking → 409; cancel + refund of the new booking
  refunds carried + new amount.
- Mini App list hides replaced rows but not real cancellations; old id
  resolves to the current booking. Report excludes replaced rows.
- Real-flow check on the dev DB: modify No X for more (Credit, then KHQR with
  leave-and-return), less and same price; cancel the new booking with refund;
  confirm the rows in the DB. Dev DB has known migration drift — confirm with
  the user before any `migrate reset`.
