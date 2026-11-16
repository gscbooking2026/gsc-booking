# Modify booking v2 — same booking number, no new table — design

Date: 2026-11-12
Scope: **Mini App only** (staff/admin modify comes later). Billed as a change
request — Modify was taken out of go-live scope on 2026-10-22
(commit `2e7478c` removed it; its Mini App screen and quote route are the
starting point for the UI here).

Replaces `2026-10-16-modify-as-new-booking-design.md`. The big differences:
no `booking_modifications` table, a real `modified` status, and the columns
are named `reference_booking_id` / `modified_count`.

## Decisions (user, 2026-11-12)

| Topic | Decision |
|---|---|
| Storage | Existing `bookings` table only. Old row → status `modified`; new row inserted |
| Booking number | Same `no` on every row of a chain |
| `reference_booking_id` | Points to the **row just before** (A ← B ← C) |
| `modified_count` | Carried across the chain: A = 0, B = 1, C = 2. Never resets |
| Cap | Max **2** modifications per booking (blocked when `modified_count = 2`) |
| Which bookings | Status `paid` only, made in the Mini App |
| What can change | Court (another court of the **same court type**), date & time, duration. **Branch and court type are fixed** (court type fixed 2026-11-16). People count and trainer stay as booked (updated 2026-11-12 during build: Mini App bookings are always full-court and never pick people or a trainer) |
| Cutoff — current session | At least 2 h before the current start, same boundary as cancel: 5:00 PM session → 3:00 PM OK, 3:01 PM blocked |
| Cutoff — new session | Same as a new booking: any start time that hasn't passed (changed 2026-11-16; was ≥ 2 h from now). Changing at 2:00 PM, 3:00 PM is OK. If the new time starts within 2 h, the customer can't cancel or change it again in the Mini App (cancel/modify 2 h rules unchanged, no extra warning) |
| Voucher | Original voucher always reapplied, even if since expired / paused / used up. Percent → re-worked on the new subtotal; fixed → the booking's stored discount (capped at the subtotal). Not counted as an extra use: the existing redemption moves to the new row |
| Price higher | Customer pays the difference: **Credit** (only if balance covers all of it, no split) or **KHQR** |
| Price lower | Difference goes back to credit at once |
| Same price | No money moves |
| While KHQR is open | Old booking stays `paid` and keeps its hours until the payment is confirmed. Failure → old booking unchanged |
| Active booking | The latest row: the one that is not `modified` and not a failed attempt |

Worked example: A = $20 − $5 voucher = $15, paid KHQR. Customer moves to a
$30 session. Fixed $5 voucher → B total $25. Due = $25 − $15 = **$10**, paid
by Credit or KHQR. A → `modified` (its $15 payment stays on A), B = `paid`,
same `no`, `reference_booking_id = A.id`, `modified_count = 1`.

## Data model (one migration)

```
bookings.reference_booking_id  BIGINT NULL  → bookings.id   (index, NOT unique:
                                              failed attempts also point at A)
bookings.modified_count        INT NOT NULL DEFAULT 0
```

- `bookings.id` is BIGINT (not UUID), so the reference is BIGINT.
- **`no` uniqueness.** Today `no` is unique on its own, so two rows can't
  share it. Replace with a partial unique index (raw SQL in the migration):

  ```sql
  DROP INDEX bookings_no_key;
  CREATE UNIQUE INDEX bookings_no_version_key
    ON bookings (no, modified_count) WHERE status <> 'failed';
  ```

  - A (0) and B (1) share `no` ✔. A fresh booking still collides on
    `(no, 0)`, so the `withBookingNo` retry keeps working — its P2002 target
    check must match the new index name.
  - `WHERE status <> 'failed'`: a failed KHQR attempt (count 1) must not
    block the customer's next try (also count 1).
  - **Risk:** Prisma 6.19 can't express a partial index in the schema. First
    implementation step: confirm `prisma migrate dev` doesn't generate a
    DROP for it. Fallback if it does: `@@unique([no, modifiedCount])` in the
    schema, and rename a failed attempt's `no` to `<no>-F<id>` when it fails.
- `BOOKING_STATUSES` gains `modified`; it joins `SLOTLESS_BOOKING_STATUSES`
  (a `modified` row holds no slots).
- `nextBookingNo` is unchanged (it already takes the MAX of plain numbers, and
  repeats of one number don't affect it).
- Payment `purpose` stays **`booking`** for the difference payment (changed
  2026-11-12 while planning): the hold sweep, /abandon, late-payment credit
  and refund code all key on `purpose === "booking"` and then work unchanged.
  A modify payment is recognised by its booking having
  `reference_booking_id` set. Credit log actions gain
  `Booking modified — paid difference` and `Booking modified — difference
  refunded`.

## Eligibility (checked on the row being modified)

1. Belongs to the customer and is the active row: status `paid`, no row with
   `reference_booking_id = this.id` that is `paid` or `pending`.
2. Made in the Mini App (`source = mini_app`).
3. `modified_count < 2`.
4. `now ≤ currentStart − 2 h` (reuse `CUSTOMER_CANCELLATION_WINDOW_HOURS`).
5. New session: same branch, same court type, `newStart ≥ now`, court active, no block,
   hours free **ignoring the hours this booking already holds**.

Errors: "This booking was already changed 2 times", "Changes close 2 hours
before the session — call the front desk", "Pick a time that hasn't passed
yet", "A change is already being paid", "The court type can't be changed"
(422, server guard; the Mini App never offers another type).

## Pricing — `quoteModification`

```
subTotal      = priceBooking(new session)
discount      = voucher: percent → re-worked on subTotal; fixed → old discount, capped at subTotal
newTotal      = subTotal − discount
due           = newTotal − old.total          (> 0 pay, < 0 back to credit, 0 nothing)
```

The voucher is reapplied without `validateCouponForBooking` (no validity,
`maxUse` or `usePerUser` checks).

## Applying the change

### A. Same price, cheaper, or more with Credit — one transaction

1. `updateMany where { id: old.id, status: 'paid', modifiedCount }` →
   `status: 'modified'`. 0 rows → 409 "This booking was changed in the
   meantime" (stops two modifies racing).
2. Delete the old booking's `booking_slots`.
3. Insert new booking: copy `no`, `customerId`, `branchId`, `couponId`,
   `source`, `trainerId`, `peopleCount`; new `courtId`, `pricingMode`,
   `billedPeople`, `rateTier`, `subTotal`, `discountTotal`, `total`;
   `status: 'paid'`, `referenceBookingId: old.id`,
   `modifiedCount: old.modifiedCount + 1`. Insert its slots.
4. Voucher: the active redemption is moved to the new booking (its `bookingId` and `discountAmount` updated), so the coupon's use count is unchanged. Before deleting the old slots, the old row's session (court, date, hours) is saved in `bookings.previous_session` (jsonb) for the notice and admin version history.
5. Money: due < 0 → credit `+|due|` ("difference refunded"); due > 0 with Credit →
   debit ("paid difference"), short balance → 422 "Not enough credits balance",
   nothing written.
6. `paymentMethodId`: old's. Exception: the extra was paid by credit and old
   was `khqr` → stays `khqr` (credit shows from the ledger, as with a split).

### B. More with KHQR — two steps

**Start (one transaction)**
- Insert the new booking as `pending` (same columns as above), holding only
  the **extra** hours (new hours the old booking doesn't already hold on the
  same court). The shared hours stay on the old booking, so nobody else can
  take them.
- Create Payment `purpose: booking`, `amount = due`, `bookingId = new`.
  `attributes.sharedSlots` = the shared hours with their **new** rate/amount
  (no table holds them while waiting).
- Old booking: untouched, still `paid`.

**Payment confirmed (`settlePayment`, one transaction)**
- Steps 1, 2 and 4 of A on the old booking; insert `attributes.sharedSlots`
  for the new booking; new booking `pending → paid`.
- Old already `modified`/changed (race) → existing "nothing to apply" path →
  money to credit.

**Timeout / closed popup (existing sweep + /abandon)**
- New booking → `failed`, its extra slots freed (existing behaviour). Old
  booking unchanged. A late payment → credit (existing
  `CREDITED_ACTION_HOLD_EXPIRED`).

## Cancel after a modify

`cancelRefundAmountTx` today sums payments and credit debits for **one**
booking id, so the new row (which carries none of A's money) would refund $0.
Change: sum over **every row with the same `no` and customer** — credit debits
(incl. "paid difference"), confirmed `booking` payments,
minus "difference refunded" credits — capped at the active row's `total`. Example
above: $15 + $10 = $25 = B.total ✔.

## Where `modified` and failed attempts must be hidden

| Place | Rule |
|---|---|
| Mini App My Bookings / Home | One card per `no`: the active row. Failed attempts hidden. Opening an old id redirects to the active row |
| Admin bookings list | Active rows only by default. Booking detail shows the history (A → B → C, with date/court/total per version) |
| Live courts | Already slot-based → no change |
| Dashboard, Trends, Customer Bookings report | Exclude `modified` and failed attempts so nothing is counted twice; not counted as a cancellation |
| Booking/credit notices, customer history | Look up by `no` → take the active row |

## Mini App UI (for review — reuses the removed screen)

Booking detail, when the booking can be modified:

```
┌───────────────────────────────┐
│ GSC-0123        PAID          │
│ Sat, 15 Nov · 17:00–18:00     │
│ Court A2 · 4 people           │
│                               │
│ [ ✎ Modify ]   [ ✕ Cancel ]   │
└───────────────────────────────┘
```

Hidden when not allowed, with a one-line reason "Changes close 2 hours
before the session" (or "A change is already being paid"). No "n changes
left" line and no "Already changed 2 times" line on the card (removed
2026-11-16): after the 2nd change the Modify button is simply not shown.

Modify screen = the booking flow (court, date, time, duration) starting from
the current choices, branch and court type locked: the Court type row shows
only the booking's own type, not tappable, and only courts of that type are
listed. The Modify button sits on the My Bookings
card next to Cancel. Summary drawer:

```
Pay more                         Cheaper                         Same price
─────────────────────            ─────────────────────           ─────────────────────
Subtotal          $30.00         Subtotal          $12.00        Subtotal      $20.00
Promo · SAVE5     −$5.00         Promo · SAVE5     −$5.00        Promo · SAVE5 −$5.00
New total         $25.00         New total          $7.00        New total     $15.00
Already paid     −$15.00         Already paid      −$15.00       Already paid −$15.00
─────────────────────            ─────────────────────           ─────────────────────
To pay            $10.00         Back to credit     $8.00        Nothing to pay
Pay with ( Credit | KHQR )
[ Pay $10.00 ]                   [ Confirm change ]              [ Confirm change ]
```

All new text in English + Khmer.

## Notifications

- Customer Telegram: "BOOKING MODIFIED — GSC-0123, change 1 of 2", old →
  new time/court, "Paid $10.00" or "$8.00 back to credit".
- Branch group: "BOOKING MODIFIED" with old → new hours.

## Out of scope

- Staff/admin modify (next phase).
- Changing branch.
- Changing court type.
- Backfilling old in-place edits.

## Testing

- Unit: cap (3rd change refused), 2 h cutoff on the current session (exactly 2 h allowed), new start under 2 h allowed and a passed start refused,
  cheaper / same / more-by-Credit / more-by-KHQR, short credit → 422 and
  nothing written, voucher reapplied when expired and not counted as an extra
  use, overlapping hours (5–6 → 5–7) under KHQR, failed attempt then retry,
  two modifies racing → one 409, cancel after modify refunds the chain total,
  `no` unique per version.
- Real flow on a phone via ngrok against the dev DB: modify → pay with KHQR →
  leave and come back → modify again → 3rd refused → cancel with refund; check
  the rows in the DB. Restart `pnpm dev` after the Prisma change.
