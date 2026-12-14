# Multi-court Booking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Mini App customer picks several courts in one checkout. Each court
becomes its own booking with its own No, and one KHQR payment (or one credit
check) pays for all of them.

**Architecture:** `createWalkInBooking` gains an internal list of courts. It
prices each court, applies the promo once to the checkout total, splits the
discount, and writes N bookings in one transaction. One-court bookings are the
N = 1 case of the same code. A new `payment_bookings` table links one payment
to its bookings. `settlePayment` and `abandonCheckout` act on every booking in
that table. The Mini App's wizard is reordered: courts and duration first, then
a time that is free on all of them.

**Tech Stack:** Next.js (repo version, read `node_modules/next/dist/docs/`
before touching routes), Prisma + Postgres, Zod, Vitest, React, lodash-es.

**Spec:** `docs/superpowers/specs/2026-12-03-multi-court-booking-design.md`

## Global Constraints
- **Do not commit.** Leave every change uncommitted for the user to review.
  This is the user's standing rule, and it replaces the skill's commit steps.
- Do only what the spec asks: no refactors or guards beyond it.
- The admin walk-in drawer and admin API stay single-court. Only the customer
  schema accepts `courtIds`.
- Every court in a checkout has the same branch, court type, date, hours and
  `full_court` pricing. `per_person` with 2+ courts → 422.
- Bookings are created in court order (`courts.code` ascending, as the Mini
  App lists them), and their numbers run in a row.
- Add-ons, the coupon redemption (whole discount) and `payments.booking_id` all
  go on the **first** booking.
- The discount is split by each booking's coupon base (court + coupon-applicable
  add-ons). The last booking takes what is left.
- Credit is all-or-nothing on the **checkout total**. A credit-paid checkout
  writes one debit per booking, for that booking's `total`.
- `payment_bookings.allocate_amount` = the booking's `total`. With one booking
  it is `payments.amount` (that also covers Modify v2 difference payments).
  `SUM(allocate_amount) = payments.amount`.
- Telegram: one `notifyBookingConfirmed(id)` per booking.
- No cap on courts. `courtIds` is 1+ unique ids.
- Step 1 price copy: `From {amount} · {n} courts` (with 1 court:
  `From {amount}`). The amount is the lowest full-court hourly rate of the
  court type × hours × courts.
- Step 2 line copy: `Starts {start}, ends {end} on both courts · {amount}`
  (with 3 or more courts: `on all {n} courts`; with 1 court: no "on … courts").
- EN and KH text keys both get added. Khmer needs the client's sign-off.
- Schema change: tell the user to restart `pnpm dev` after the migration.
- Verify the real flow on the dev DB and a phone, not only unit tests.

## Review Focus
1. **A payment opened before the deploy** (one-court, still `pending`) must
   still confirm. The backfill row makes `settlePayment` find its booking.
   Owned by Task 1 + Task 4.
2. **The sweep releases one booking of a group just before ABA approves.**
   Neither booking may end `paid`. The whole amount becomes credit and both
   are `failed`. Owned by Task 4.
3. **A promo with a minimum spend** is judged on the checkout total, not on
   each booking (2 × $24 clears a $40 minimum). Owned by Task 3.
4. **Credit equal to the checkout total to the cent** takes the credit path
   with N debits. One cent short goes to KHQR, or 422 if Credit was picked.
   Owned by Task 3.
5. **Going back to step 1 and changing the courts or duration after a time was
   picked.** A start time that is no longer free on every picked court is
   cleared, not sent. Owned by Task 7.

---

### Task 1: `payment_bookings` table + backfill

**Files:**
- Modify: `prisma/schema.prisma` (new model after `Payment`; back-relations on
  `Payment` and `Booking`)
- Create: `prisma/migrations/20261204100000_payment_bookings/migration.sql`

**Interfaces:**
- Produces: Prisma model `PaymentBooking { id, paymentId, payment, bookingId,
  booking, allocateAmount: Decimal(8,2), createdAt, updatedAt }`, with
  `@@unique([paymentId, bookingId])`, `@@index([bookingId])`, and
  `@@map("payment_bookings")`. Relations `Payment.paymentBookings` and
  `Booking.paymentBookings`. Copy the comment from the spec's "New table"
  block onto the model.

- [ ] **Step 1: Add the model and relations to `prisma/schema.prisma`** exactly
  as the spec's "New table `payment_bookings`" block shows.
- [ ] **Step 2: Write the migration.** Create the table, the unique key, the
  index and both foreign keys. Then backfill:
  ```sql
  INSERT INTO payment_bookings (payment_id, booking_id, allocate_amount, created_at, updated_at)
  SELECT id, booking_id, amount, created_at, NOW()
  FROM payments WHERE booking_id IS NOT NULL;
  ```
- [ ] **Step 3: Apply it to the dev DB.** Run `pnpm prisma migrate dev`.
  Expected: the migration applies and the client is generated.
- [ ] **Step 4: Check the backfill.** Run
  `SELECT (SELECT COUNT(*) FROM payments WHERE booking_id IS NOT NULL) AS p, (SELECT COUNT(*) FROM payment_bookings) AS pb;`.
  Expected: `p = pb`.
- [ ] **Step 5: Tell the user to restart `pnpm dev`.** Leave the change
  uncommitted.

### Task 2: Pure helpers (discount split, booking numbers)

**Files:**
- Create: `lib/core/multi-court.ts`
- Create: `lib/core/multi-court.test.ts`
- Modify: `lib/core/bookings.ts` (`nextBookingNo`, `withBookingNo`)

**Interfaces:**
- Produces:
  - `splitDiscount(discount: number, bases: number[]): number[]`. Each share is
    `roundToCents(discount × base / sum(bases))`. The last share is
    `discount − sum(others)`. Returns all zeros when `discount` is 0 or the sum
    of bases is 0.
  - In `bookings.ts`: `nextBookingNos(count: number): Promise<string[]>` gives
    `count` consecutive numbers after the current MAX.
  - `withBookingNos<T>(count, create: (nos: string[]) => Promise<T>)` uses the
    same retry rule as today. `withBookingNo(create)` becomes
    `withBookingNos(1, ([no]) => create(no))`.

- [ ] **Step 1: Write failing tests** in `lib/core/multi-court.test.ts`:
  ```ts
  expect(splitDiscount(6.8, [44, 24])).toEqual([4.4, 2.4]);
  expect(splitDiscount(5, [24, 24, 24])).toEqual([1.67, 1.67, 1.66]);
  expect(splitDiscount(4.8, [24, 24])).toEqual([2.4, 2.4]);
  expect(splitDiscount(3, [30])).toEqual([3]);
  expect(splitDiscount(0, [24, 24])).toEqual([0, 0]);
  ```
- [ ] **Step 2: Run** `pnpm vitest run lib/core/multi-court.test.ts`.
  Expected: FAIL, because `splitDiscount` doesn't exist yet.
- [ ] **Step 3: Implement `splitDiscount`. Then implement `nextBookingNos` and
  `withBookingNos` in `bookings.ts`.** Reuse the existing
  `SUBSTRING … MAX` query, then map `current + 1 … current + count` through
  the same padding.
- [ ] **Step 4: Add a test to `lib/core/bookings.test.ts`** with `$queryRaw`
  mocked to `[{ n: 938n }]`. `nextBookingNos(2)` →
  `["GSC-0939", "GSC-0940"]`. `nextBookingNos(1)` → `["GSC-0939"]`.
- [ ] **Step 5: Run** `pnpm vitest run lib/core/multi-court.test.ts lib/core/bookings.test.ts`.
  Expected: PASS. Existing tests still pass.

### Task 3: Create and quote N bookings in one checkout

**Files:**
- Modify: `lib/core/bookings.ts`. Touch `customerBookingInputSchema`,
  `createCustomerBooking`, `createWalkInBooking`, `quoteBooking` and the
  catch block's 409.
- Test: `lib/core/bookings.test.ts`

**Interfaces:**
- Consumes: `splitDiscount` and `withBookingNos` from Task 2.
- Produces:
  - `customerBookingInputSchema` = the current one with `courtId` omitted and
    `courtIds: z.array(z.string().min(1)).min(1).refine(unique, "Pick each court once")`
    added.
  - `createWalkInBooking(input: WalkInBookingInput & { courtIds?: string[] }, …)`
    returns `{ ...bookings[0], bookings: Booking[], creditApplied: number, bankDue: number }`,
    where `bookings` is in court order. Admin callers keep reading the first
    booking's fields as today.
  - `createCustomerBooking(input, customerId, options)` passes `courtIds`, plus
    `courtId: courtIds[0]` so the walk-in input type still fits.
  - `quoteCustomerBooking` returns today's fields. `subTotal`, `discount` and
    `total` are checkout totals. It adds
    `courts: { courtId: string; code: string; subTotal: number }[]`.

- [ ] **Step 1: Write failing tests** in `bookings.test.ts`, in a new
  `describe("createCustomerBooking — multi-court")`. Mock 2 courts at $12/h,
  2 hours, the same court type.
  - KHQR path: `bookings.length === 2`, numbers `GSC-0939` and `GSC-0940`,
    each `subTotal` 24 and `total` 24. `bankDue === 48`. Both `pending`.
  - 10% code and Coach $10/h on the first booking: totals 39.60 and 21.60.
    `couponRedemption.create` is called once, for the first booking, with
    `discountAmount: 6.8`. `bookingAddOns` exist only on the first booking.
  - Minimum spend: a coupon with `minSpend 40` is accepted (checkout base 48).
  - Credit balance exactly 48 with `payWith: "credits"`: both `paid`, and
    `debitCustomerCreditTx` is called twice with 24 and 24. Balance 47.99 with
    `payWith: "credits"` → `BookingError` 422.
  - Courts of different court types → 422. Duplicate `courtIds` → schema
    error. `per_person` with 2 courts → 422.
  - The unique-slot error while creating → 409 with the message
    `"Badminton 2 was just taken — pick another time."`. Name the court by
    looking up which `booking_slots` row now holds the hour (one court:
    today's message is unchanged).
  - One court (`courtIds: [id]`): the result equals what today's tests expect.
    All existing `createCustomerBooking` tests stay green after switching their
    input to `courtIds`.
- [ ] **Step 2: Run** `pnpm vitest run lib/core/bookings.test.ts`.
  Expected: the new tests FAIL.
- [ ] **Step 3: Implement it in `createWalkInBooking`.**
  1. Load every court (`courtIds ?? [courtId]`). Run the current per-court
     checks on each, then the same branch + court type check, then the
     `per_person` check.
  2. Sort the courts by `code`.
  3. `priceBooking` each court.
  4. `resolveAddOns` for the first court only. Every other court uses its own
     priced subTotal as both its subTotal and its coupon base.
  5. Inside the transaction:
     - Apply the coupon once to `sum(couponBase)`.
     - Split the discount with `splitDiscount(discount, bases)`.
     - Work out each booking's `total` and `bookingPriceBreakdown`.
     - Run `miniAppSplit` / `creditAllOrNothing` on the checkout total.
     - Create the bookings in order with `withBookingNos(courts.length, …)`.
     - Write one redemption, on the first booking.
     - If credit pays, debit each booking's `total`.
- [ ] **Step 4: Update `quoteBooking`** to price `courtIds` the same way and
  return `courts`.
- [ ] **Step 5: Run** `pnpm vitest run lib/core/bookings.test.ts`.
  Expected: all PASS.

### Task 4: One payment, many bookings — create, settle, abandon

**Files:**
- Modify: `lib/core/payments.ts` (`createBookingPayment`, `settlePayment`,
  `abandonCheckout`, the notice block after the transaction)
- Modify: `lib/core/booking-modify.ts:657` (the caller wraps its one booking in
  an array)
- Test: `lib/core/payments.test.ts`

**Interfaces:**
- Consumes: `PaymentBooking` from Task 1, and `bookings` from Task 3.
- Produces:
  - `createBookingPayment(bookings: BookingForPayment[], input, customerId)`:
    - `booking_id` = `bookings[0].id`.
    - `courtTotal` / `discountTotal` = the sums over the bookings.
    - Nested `paymentBookings.create`, one per booking. `allocateAmount` =
      `b.total`, or `input.amount` when `bookings.length === 1`.
  - `paymentBookingIds(tx, paymentId): Promise<bigint[]>` returns the ids in
    booking-id order.

- [ ] **Step 1: Write failing tests** in `payments.test.ts`:
  - `createBookingPayment([b601, b602], { amount: 48, … })` writes
    `bookingId: 601n`, `courtTotal: 48`, and 2 `paymentBookings` of 24.
  - Settle an approved payment for 2 pending bookings: `updateMany` with
    `id: { in: [601n, 602n] }` → `count 2`, `settledAs "booking"`, and
    `notifyBookingConfirmed` called for 601n and 602n.
  - **Review Focus 2:** settle when the claim returns `count 1` of 2. The
    claimed booking is put back to `pending`, `expireBookingHoldTx` runs for
    both, the credit top-up is for the whole 48, `creditedReason
    "hold-expired"`, and no notice is sent.
  - **Review Focus 1:** a one-court payment with a single backfilled row
    settles exactly as today.
  - Abandon on a 2-booking payment: `expireBookingHoldTx` for both ids,
    outcome `"released"`.
  - Modify v2 payment (one booking, `referenceBookingId` set): it still takes
    the `settleModificationTx` branch.
- [ ] **Step 2: Run** `pnpm vitest run lib/core/payments.test.ts`.
  Expected: the new tests FAIL.
- [ ] **Step 3: Implement it.**
  - In `settlePayment`, claim every booking with one `updateMany`.
  - If the count is lower than `ids.length` (but above 0), undo it with
    `updateMany({ id: { in: ids }, status: "paid" } → "pending")`, expire each,
    and fall through to the existing hold-expired credit path.
  - The Modify and `promisedCredit` branches read `ids[0]`.
  - After the commit, notify each id unless it was a modification.
  - In `abandonCheckout`, expire each id.
  - Update the `booking-modify.ts` caller to pass `[booking]`.
- [ ] **Step 4: Run**
  `pnpm vitest run lib/core/payments.test.ts lib/core/booking-modify.test.ts`.
  Expected: all PASS.

### Task 5: Customer API routes

**Files:**
- Modify: `app/api/customer/bookings/route.ts` (POST)
- Modify: `app/api/customer/coupons/apply/route.ts` (schema only, through
  Task 3)
- Test: `app/api/customer/bookings/route.test.ts`

**Interfaces:**
- Consumes: `createCustomerBooking` (Task 3) and
  `createBookingPayment(bookings[])` (Task 4).
- Produces: the POST 201 body. It keeps `booking: { id, no }` (the first
  booking) and adds `bookings: { id: string; no: string; courtCode: string }[]`.
  `breakdown.total` is the checkout total. `payment` is unchanged. On the
  credit path, `notifyBookingConfirmed` runs once per booking.

- [ ] **Step 1: Write failing route tests.**
  - With `courtIds` of 2 and KHQR, the response has 2 `bookings` and
    `breakdown.total 48`. `createBookingPayment` gets both bookings.
  - On the credit path, `notifyBookingConfirmed` is called twice.
  - A body with `courtId` (old client) → 400.
- [ ] **Step 2: Run** `pnpm vitest run app/api/customer/bookings/route.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement it.** Pass `booking.bookings` to
  `createBookingPayment`, loop the notices, and add `bookings` to both 201
  bodies.
- [ ] **Step 4: Run the same test.** Expected: PASS.

### Task 6: Admin booking detail shows the shared payment

**Files:**
- Modify: `lib/core/bookings.ts` `getBooking`. Replace the `payments` include
  with `paymentBookings: { include: { payment: { include: { paymentMethod: true } } }, orderBy: { createdAt: "desc" } }`,
  mapped to `payments: { id, paymentMethod, amount, allocateAmount, status, createdAt }[]`.
- Modify: `app/admin/(dashboard)/bookings/booking-detail-dialog.tsx`. Add
  `allocateAmount: string` to the type. When `allocateAmount !== amount`, the
  row's right side reads `{allocate} of {amount} · {status}`. Otherwise it
  stays as today.
- Test: `lib/core/bookings.get-booking.test.ts`

- [ ] **Step 1: Write a failing test.** `getBooking(602n)`, which has one
  `paymentBookings` row (allocate 24, payment amount 48), returns
  `payments[0]` with `amount "48"` and `allocateAmount "24"`.
- [ ] **Step 2: Run** `pnpm vitest run lib/core/bookings.get-booking.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement the include, the mapping and the dialog row.**
- [ ] **Step 4: Run the same test.** Expected: PASS.

### Task 7: Mini App wizard — courts + duration first, then time

**Files:**
- Create: `app/(mini-app)/book/multi-court.ts` (pure)
- Create: `app/(mini-app)/book/multi-court.test.ts`
- Modify: `app/(mini-app)/book/book-client.tsx`
- Modify: `app/(mini-app)/_i18n/messages/en/book.ts`, `…/km/book.ts`

**Interfaces:**
- Consumes: `AvailableCourt` (`app/(mini-app)/_lib/types.ts`),
  `halfHoursFromStart` (`lib/time.ts`), and the POST body from Task 5.
- Produces (pure):
  - `freeStartMarks(courts: AvailableCourt[], durationMinutes: number): Set<string>`
    returns the half-hour starts where every block of the session is
    `available` on **every** court.
  - `fromPrice(courts: AvailableCourt[], durationMinutes: number, courtCount: number): number | null`
    = the lowest non-null `fullCourtRate` × hours × `courtCount`. It returns
    null when there are no courts.
  - `courtSessionTotal(court: AvailableCourt, start: string, durationMinutes: number): number`.

- [ ] **Step 1: Write failing tests** in `multi-court.test.ts`. The fixtures
  use Court 1, free 17:00–20:00, and Court 2, free 17:00–18:30 with its 19:00
  block taken. Rates are $12/h before 18:00 and $15/h from 18:00.
  - `freeStartMarks([c1, c2], 120)` has `"17:00"` and no `"18:00"` (that
    session would run into the 19:00 block taken on Court 2).
  - `freeStartMarks([c1], 120)` has `"18:00"`.
  - `fromPrice` with rates 12 (before 18:00) and 15 (from 18:00), 120 min, 2
    courts → `48`.
  - `courtSessionTotal(c1, "17:00", 120)` → `27`.
  - **Review Focus 5:** a start that was valid for `[c1]` is missing from
    `freeStartMarks([c1, c2], 120)`. The wizard uses this to clear
    `startTime`.
- [ ] **Step 2: Run** `pnpm vitest run "app/(mini-app)/book/multi-court.test.ts"`.
  Expected: FAIL.
- [ ] **Step 3: Implement the three helpers.**
- [ ] **Step 4: Rework `BookWizard`.**
  - `Step` becomes `"court" | "time" | "add-ons" | "payment" | "booked" | "credited"`.
  - `courtId` becomes `courtIds: string[]`.
  - Step "court" shows: court type, date, the duration stepper (min/max as
    today, with the `fromPrice` line), and a 2-column checkbox grid of active
    courts with `{rate} / hour`. A "{n} selected" header sits above the grid.
    The button reads "Continue · {n} courts" and is disabled with 0 courts.
  - Step "time" shows: the chips of the picked courts (a tap goes back to
    "court"), the hour grid from `freeStartMarks`, the start-time row, the
    end/amount line, the hint "Times shown are free on every selected court
    for the full {duration} block.", and the empty-state message when there
    are no times.
  - Changing the courts, duration or date clears `startTime` when it is not
    in `freeStartMarks`.
  - `selectionBody()` sends `courtIds` in court order.
  - `selectionKey` uses the joined ids.
  - The add-ons footer and the summary list one row per court,
    `{code} {courtSessionTotal}`. The receipt shows the numbers joined
    ("GSC-0939, GSC-0940") from `res.bookings` (KHQR: kept on
    `bookingCheckout`).
  - A 409 on Pay sends the customer back to "time", refetches availability and
    shows the server message.
  - Remove `refusedCourtId`. It only served the single-court 409.
- [ ] **Step 5: Add the text keys, EN and KH.** Mark the KH ones for sign-off.
  - `book.court.chooseCourts` "Choose courts"
  - `book.court.courtsHint` "Tap to select one or more courts to play side by side."
  - `book.court.selected` "{n} selected"
  - `book.court.perHour` "{price} / hour"
  - `book.court.fromPrice` "From {amount} · {n} courts"
  - `book.court.fromPriceOne` "From {amount}"
  - `book.court.durationHint` "{price} / hour per court. You pick the start time in the next step."
  - `book.court.continueCourts` "Continue · {n} courts"
  - `book.time.heading` { before: "SELECT", accent: "TIME", after: "" }
  - `book.time.allCourtsHint` "Times shown are free on every selected court for the full {duration} block."
  - `book.time.endsOnBoth` "Starts {start}, ends {end} on both courts · {amount}"
  - `book.time.endsOnAll` "Starts {start}, ends {end} on all {n} courts · {amount}"
  - `book.time.endsOne` "Starts {start}, ends {end} · {amount}"
  - `book.time.noneFree` "No time is free on all {n} courts. Go back and pick fewer courts."
- [ ] **Step 6: Run** `pnpm vitest run "app/(mini-app)/book"` and `pnpm tsc --noEmit`.
  Expected: PASS, no type errors.

### Task 8: Real-flow check (dev DB + phone)

- [ ] **Step 1: Run the whole suite.** Run `pnpm test`. Expected: all pass.
- [ ] **Step 2: On a phone via ngrok, book 2 courts with KHQR.**
  - The flow: pick 2 courts → pick a time → Pay → approve in ABA.
  - In the DB: 2 `paid` bookings with consecutive numbers, 1 payment, and 2
    `payment_bookings` rows that add up to the amount.
  - Telegram sends 2 customer messages and 2 group messages.
- [ ] **Step 3: Check the other screens.**
  - My Bookings shows 2 cards.
  - The Live board shows both courts taken.
  - The admin detail of the second booking shows `$24.00 of $48.00`.
- [ ] **Step 4: Cancel one booking** from the Mini App. Only that court is
  freed, and a refund of its `total` goes to credit.
- [ ] **Step 5: Book again with Credit** (balance ≥ total). Expected: 2
  debits, both bookings `paid`, no payment row.
- [ ] **Step 6: Close the ABA popup** on a fresh 2-court checkout. Expected:
  both bookings `failed` and both courts free.
- [ ] **Step 7: Book one court.** Expected: it works as before, with 1
  `payment_bookings` row.
- [ ] **Step 8: Report the results to the user,** including what was only
  unit-tested. Leave everything uncommitted.
