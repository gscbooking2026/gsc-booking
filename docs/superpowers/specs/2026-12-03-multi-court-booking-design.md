# Multi-court booking — design (2026-12-03, revised 2026-12-04)

## Why
A customer wants Court 1 + Court 2, Sat 6 Dec, 18:00–20:00, paid in one go.
Today a booking has exactly one court. Multi-court was "explicitly declined" for
the rebuild (`docs/KNOWLEDGE.md` §7, `docs/ARCHITECTURE.md`), so this is a
**scope change**. Confirm it with the client.

## Decision (2026-12-04): split bookings
**One booking per court**, each with its own booking No (`GSC-0939`,
`GSC-0940`). **One KHQR payment** pays for all of them. A new table,
`payment_bookings`, records which bookings a payment paid and how much went to
each.

This replaces the 2026-12-03 draft (one booking with several courts in
`booking_slots`). The reason to switch: every booking stays a normal one-court
booking. Admin Edit, Modify, Cancel, the Live board, notices, reports and Daily
Sales all keep working unchanged. Only checkout and payment settlement need to
know that bookings can be grouped.

## Goals
- Mini App: pick courts and duration first, then a time that is free on every
  picked court. Pay once.
- After paying, My Bookings shows one card per court. Each card can be modified
  and cancelled on its own.
- One-court bookings behave exactly as they do today.

## Non-goals
- Admin walk-in drawer making multi-court bookings (staff stay single-court).
- Different hours, dates or court types per court in one checkout.
- Per-person pricing in a multi-court checkout.
- A Credit + KHQR split. Credit stays all-or-nothing
  (see "Credit all-or-nothing").

## Rules
- All courts in one checkout share the branch, court type, date, start time,
  duration and `full_court` pricing.
- **Order:** bookings are created in court order (the same order as the step 1
  list), so the first court gets the lower number.
- **Price per booking** = that court's slots, priced by the existing
  `priceBooking`, so peak/off-peak and the rate tier still apply per slot.
- **Promo:** the code is checked once, against the checkout total. The
  discount is split across the bookings by their size. The last booking takes
  whatever is left, so the shares add up exactly with no 1-cent gap. Inside each
  booking, `booking_discount` and `add_ons_discount` are split as today.
- **Coupon use:** one `coupon_redemptions` row, on the **first** booking, with
  the whole discount. A 2-court checkout uses the code once (`maxUse` /
  `usePerUser`). Every booking in the group gets `coupon_id`.
- **Add-ons** (step 3) go on the **first** booking only. A per-hour add-on
  (Coach) counts the session hours once: 2 h, not 2 h × 2 courts.
- **Customer note:** copied to every booking.
- **Credit (all-or-nothing):** credit can pay only if the balance covers the
  whole checkout total. If it does, there is one debit row per booking, for
  that booking's total, so each booking can be refunded on its own. If it
  doesn't, the customer pays everything by KHQR.
- **KHQR:** one `payments` row for the whole checkout total. It gets one
  `payment_bookings` row per booking, with `allocate_amount` = that booking's
  `total`. The rows add up to `payments.amount`.
- **Hold:** every booking in the checkout is `pending` and has the same
  `created_at`, so the holds lapse together. When the payment is approved, all
  of them become `paid` together, or none do.
- **After payment the bookings are independent.** Cancelling one refunds that
  booking's `total` (its `allocate_amount`) and frees only its court. Modify v2
  and admin Edit work on one booking as today.

## Data model

### New table `payment_bookings`
```prisma
// Which bookings one payment paid, and how much of the payment went to each
// (2026-12-04, multi-court). Written for every booking payment. A one-court
// booking gets one row (allocate_amount = payments.amount); a multi-court
// checkout gets one row per court. SUM(allocate_amount) = payments.amount.
model PaymentBooking {
  id             BigInt    @id @default(autoincrement())
  paymentId      BigInt    @map("payment_id")
  payment        Payment   @relation(fields: [paymentId], references: [id])
  bookingId      BigInt    @map("booking_id")
  booking        Booking   @relation(fields: [bookingId], references: [id])
  allocateAmount Decimal   @map("allocate_amount") @db.Decimal(8, 2)
  createdAt      DateTime? @default(now()) @map("created_at")
  updatedAt      DateTime? @updatedAt @map("updated_at")

  @@unique([paymentId, bookingId])
  @@index([bookingId])
  @@map("payment_bookings")
}
```
Back-relations: `Payment.paymentBookings PaymentBooking[]` and
`Booking.paymentBookings PaymentBooking[]`.

The same migration **backfills** a row for every existing payment that has a
booking: `INSERT INTO payment_bookings (payment_id, booking_id, allocate_amount)
SELECT id, booking_id, amount FROM payments WHERE booking_id IS NOT NULL`. This
means settle and abandon can read only `payment_bookings`, including for
payments that were still open during the deploy.

Note: `booking_payment_allocations` was dropped on 2026-10-22, when Modify was
removed. This new table has a narrower job: it maps one payment to its bookings.
It doesn't record how a booking was split between credit and bank money. That
still comes from the ledger plus `bookings.payment_method_id`.

### What stays
| Column | Meaning |
|---|---|
| `payments.booking_id` | Kept. It points at the **first** booking of the checkout, so Modify v2 and every existing reader keep working. The full list is in `payment_bookings`. |
| `bookings.*` | Unchanged. Each booking is one court with its own `no`, slots, totals and status. |
| `booking_slots` | Unchanged. Each booking's slots are for its own court only. |
| `credit_history_logs.booking_id` | One debit per booking (credit path). |

### Example rows
Court 1 + Court 2, Thu 3 Dec, 17:00–19:00, $12/h, paid by KHQR.

```
bookings
 id   no        court_id       booking_amount  add_ons_amount  sub_total  total  status
 601  GSC-0939  11 (Badm. 1)   24.00           0.00            24.00      24.00  paid
 602  GSC-0940  12 (Badm. 2)   24.00           0.00            24.00      24.00  paid

payments
 id   booking_id  purpose  court_total  amount  status
 900  601         booking  48.00        48.00   confirmed   ← one KHQR

payment_bookings
 payment_id  booking_id  allocate_amount
 900         601         24.00
 900         602         24.00
                         ─────
                         48.00 = payments.amount
```

With a promo of 10% and Coach $10/h (on the first booking):
```
                 booking_amount  add_ons_amount  sub_total  discount_total  total
 GSC-0939 (C1)   24.00           20.00           44.00      4.40            39.60
 GSC-0940 (C2)   24.00            0.00           24.00      2.40            21.60
 checkout                                        68.00      6.80            61.20

coupon_redemptions: one row, booking 601, discount_amount 6.80
payment_bookings:   601 → 39.60, 602 → 21.60   (payments.amount 61.20)
```

## Settlement (`lib/core/payments.ts`)
A helper `paymentBookingIds(tx, paymentId)` reads `payment_bookings` in
booking-id order.

- **Approved (`settlePayment`, purpose `booking`):**
  - Claim **all** the bookings with one
    `updateMany({ id: { in: ids }, status: "pending" } → "paid")`.
  - If the count equals `ids.length`, all are confirmed.
  - If it is lower (the sweep released one first), undo the claim (`paid` →
    `pending`), run `expireBookingHoldTx` on every booking, and credit the whole
    `payments.amount` as credit, the same as the hold-expired path today.
  - The Modify v2 branch (`referenceBookingId != null`) only ever has one
    booking, so it stays as it is.
  - Split credit (`promisedCredit`) is never above 0 for a multi-court checkout.
- **Abandon (`abandonCheckout`):** run `expireBookingHoldTx` on every id.
- **Sweep (`expireStaleBookingHolds`):** no change. The bookings share
  `created_at`, so they lapse in the same run.
- **Notices:** call `notifyBookingConfirmed(id)` once per booking. The customer
  and the branch group each get one message per court.

## Create (`lib/core/bookings.ts`)
- `customerBookingInputSchema`: add `courtIds: string[]` (1 to N, unique). The
  Mini App always sends `courtIds`, even for one court. `walkInBookingInputSchema`
  and the admin drawer don't change.
- New `createCustomerBookings(input, customer)`:
  1. Load every court. Check that they share a branch and court type, and that
     each is active and not under maintenance. Refuse `per_person` with 2+
     courts (422).
  2. Price each court with `priceBooking`. Put the add-ons on the first one. Run
     the coupon once on the sum, then split the discount by size (see Rules).
  3. Choose credit or KHQR on the checkout total (all-or-nothing).
  4. In **one transaction**, create the N bookings with consecutive numbers,
     their slots, one coupon redemption (first booking), and either the credit
     debits or a `pending` status for the KHQR hold.
  5. If any court is taken (the unique index), the whole transaction fails
     with a 409 that names the court. Nothing is written.
  6. KHQR: `createBookingPayment` takes the list of bookings, sets
     `booking_id` to the first, uses the total of all of them, and writes the
     `payment_bookings` rows.
- Booking numbers: `withBookingNo` is extended to hand out N consecutive
  numbers (`nextBookingNo` + 0..N-1). On a `no` collision it retries the same
  way as today.
- One-court Mini App bookings go through the same path with N = 1, and write
  one `payment_bookings` row.
- `quoteCustomerBooking` (`app/api/customer/coupons/apply/route.ts`) takes
  `courtIds` and returns the checkout total plus one line per court.

## Reads
Each booking is one court, so the list, detail, Live board, ticket, Telegram,
Daily Sales and the customer API **don't change**.

The only reader that changes is the admin booking detail's payment section
(`booking-detail-dialog.tsx`, `lib/core/customers.ts` if it lists booking
payments). It reads payments through `paymentBookings`, so GSC-0940 shows the
KHQR payment that paid it as `$24.00 of $48.00`. Without this change, only the
first booking would show the payment.

## Screens (from the reference mock-up, Flow 2)

**The step order changes for every Mini App booking, including one court.**
Courts and duration come first, then the time.

### Step 1 · Date, duration, courts
```
STEP 1 OF 4
COURT TYPE      [Badminton] [Pickleball - Standard] [Pickleball - VIP]
PICK A DATE     [Thu 3] [Fri 4] [Sat 5] …
SELECT DURATION
  (−)        2h          (+)
$12.00 / hour per court. You pick the start time in the next step.

CHOOSE COURTS                         2 selected
Tap to select one or more courts to play side by side.
┌─────────────────┐ ┌─────────────────┐
│ Badminton 1 [✓] │ │ Badminton 2 [✓] │
│ $12.00 / hour   │ │ $12.00 / hour   │
└─────────────────┘ └─────────────────┘
┌─────────────────┐ ┌─────────────────┐
│ Badminton 3 [ ] │ │ Badminton 4 [ ] │
└─────────────────┘ └─────────────────┘

[        CONTINUE · 2 COURTS        ]
```
- Two-column checkbox grid. Courts that are inactive or under maintenance are
  hidden, as today.
- There is no time yet, so courts aren't greyed for being booked. That is
  checked in step 2.
- No total under the duration (removed 2026-12-04): only the hint line with
  the per-court hourly rate. The exact price shows in step 2.

### Step 2 · Select time
```
STEP 2 OF 4
SELECT TIME
Thu, Dec 3 · 2 hours · Grand Sports Center
[✎ Badminton 1] [✎ Badminton 2]

CHOOSE A TIME
 7:00 AM  8:00 AM  9:00 AM      (struck through = not free on every court)
 2:00 PM  4:00 PM [5:00 PM] 6:00 PM …
Times shown are free on every selected court for the full 2-hour block.

START TIME   [5:00 PM] [5:30 PM]
Starts 5:00 PM, ends 7:00 PM on both courts · $54.00

[              CONTINUE              ]
```
- The client works this out from `/api/customer/availability`, which already
  returns hours per court. An hour is free when every block from the start to
  the end is free on **all** picked courts. No API change.
- If no time works: "No time is free on all {n} courts. Go back and pick fewer
  courts."
- The court chips go back to step 1.

### Step 3 · Add-ons
Same as today. The footer lists one row per court (`Badminton 1 $24.00`,
`Badminton 2 $24.00`).

### Step 4 · Summary
```
Branch        Grand Sports Center
Date & time   Thu, Dec 3 · 5:00 PM–7:00 PM
Duration      2 hours
Badminton 1                 $24.00
Badminton 2                 $24.00
Promo code                       —
Credit                           —
──────────────────────────────────
Total                       $48.00
[            PAY $48.00            ]
```

### My Bookings
There are two normal cards, `GSC-0939 · Badminton 1` and
`GSC-0940 · Badminton 2`, each with Modify and Cancel. This needs no code
change.

## Changes by file
- `prisma/schema.prisma` and a new migration: `payment_bookings` plus the
  backfill. Restart `pnpm dev` afterwards.
- `lib/core/bookings.ts`: `courtIds` in the customer schema,
  `createCustomerBookings`, discount split, N booking numbers.
- `lib/core/payments.ts`: `createBookingPayment` takes a list of bookings and
  writes `payment_bookings`. `settlePayment` and `abandonCheckout` loop over
  `paymentBookingIds`. Notices go out per booking.
- `app/api/customer/bookings/route.ts` (POST): pass `courtIds` and return the
  list of bookings plus the payment.
- `app/api/customer/coupons/apply/route.ts`: quote with `courtIds`.
- `app/(mini-app)/book/book-client.tsx`: new step order (step 1 =
  type/date/duration/courts, step 2 = time), the checkbox grid, the time
  intersection, per-court summary rows, and `courtIds` in the payload.
- `app/admin/(dashboard)/bookings/booking-detail-dialog.tsx`: payments read via
  `paymentBookings`.
- Text keys (EN + KH, Khmer needs sign-off): `book.courts.title`,
  `book.courts.hint`, `book.courts.selected`, `book.continueCourts`,
  `book.time.allCourtsHint`, `book.time.endsOnAll`, `book.time.noneFree`.

## Tests
- 2 courts by KHQR: 2 bookings, numbers in a row, 1 payment, 2
  `payment_bookings` rows that add up to `payments.amount`.
- Approve: both `paid`. Abandon: both `failed`, both courts free.
- Approve after the sweep released one: neither ends up `paid`, the amount is
  credited, and both are `failed`.
- One court taken: 409, no rows at all.
- 2 courts by credit: two debits, one per booking total. A balance short of the
  sum is refused (402).
- Promo 10% on $68 with Coach on the first booking: $39.60 + $21.60, one
  redemption, `maxUse` counted once.
- Cancel GSC-0940 only: it refunds $21.60, frees Court 2, and GSC-0939 stays
  paid.
- Backfill: an open one-court payment from before the deploy still settles.
- Step 2 intersection: an hour free on Court 1 but taken on Court 2 is not
  offered. A 30-minute start that crosses a taken block is not offered.

## Constraints
- Code is left uncommitted for review.
- Schema change: run the migration on the dev DB and restart `pnpm dev`. Prod
  gets it with the deploy (`prisma migrate deploy`).
- Verify the real flow on a phone: 2 courts → KHQR → both paid → 2 cards in My
  Bookings → Live board shows both → cancel one → only that court is freed.

## Decided (2026-12-04)
- **Add-ons** go on the first booking only. Cancelling that booking also refunds
  the add-ons.
- **Telegram:** one message per court, using the existing notice with no new
  format.
- **Courts per checkout:** no cap. The customer can pick every active court of
  the type (`courtIds` max = the number of those courts).

- **Coupon use on cancel:** accepted as is. The use lives on the first
  booking. Cancelling only that booking hands the use back (today's cancel
  rule), even though the other bookings keep their discount share. It is rare
  and costs at most one extra use of a code, so there is no checkout-group
  column and no moving the use.
- **Step 1 price:** first decided as a "From" price; removed 2026-12-04 at
  the user's request. Step 1 shows only "$12.00 / hour per court…". Step 2
  shows the exact total for the picked
  start: "Starts 5:00 PM, ends 7:00 PM on both courts · $54.00".

No open questions left.
