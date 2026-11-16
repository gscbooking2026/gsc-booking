# Modify Booking v2 (Mini App) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a Mini App customer modify a `paid` booking up to 2 times. The old row becomes `modified` and a new row with the same booking number replaces it, paying or crediting the price difference.

**Architecture:** Two columns on `bookings` (`reference_booking_id`, `modified_count`) and a partial unique index on `(no, modified_count)`. A new module `lib/core/booking-modify.ts` checks eligibility, quotes, and applies. Credit, same-price and cheaper changes apply in one transaction. KHQR creates a `pending` new row holding only the extra hours, and `settlePayment` finishes the change when the payment is confirmed. Every booking read goes through one "active version" filter.

**Tech Stack:** Next.js 16.3 (read `node_modules/next/dist/docs/` before writing routes — this is not the Next.js in your training data), Prisma 6.19 + Postgres, zod, vitest (mocked-Prisma style, see the top of `lib/core/bookings.test.ts`), pnpm.

**Spec:** `docs/superpowers/specs/2026-11-12-modify-booking-v2-design.md`

## Global Constraints

- **Do not commit.** The user reviews uncommitted changes (standing rule). Every task ends with "leave uncommitted", not `git commit`.
- After any `schema.prisma` change, tell the user to restart `pnpm dev` (the running server keeps the old Prisma client).
- Dev DB has migration drift. **Never run `prisma migrate reset`** without asking the user.
- Mini App only. No staff/admin modify UI. Branch can never change.
- Cap: `modified_count` max **2**; it carries across the chain (A=0, B=1, C=2) and never resets.
- Cutoff: `now ≤ currentStart − 2h` (exactly 2h allowed) **and** `newStart ≥ now + 2h`. Reuse `CUSTOMER_CANCELLATION_WINDOW_HOURS` (`lib/core/bookings.ts:1750`).
- Voucher: always reapplied with no validity/limit checks. Percent is recalculated on the new subtotal; fixed = `discountValue`; both capped at the subtotal and rounded the same way as `evaluateCoupon` (`lib/core/coupon-rules.ts:78-86`).
- Credit is all-or-nothing (`creditAllOrNothing` in `lib/core/payment-split.ts`). Short balance → 422 `"Not enough credits balance"`, nothing written.
- The difference payment uses `purpose: "booking"` (not a new purpose). It is a modify payment when its booking has `referenceBookingId != null`.
- Credit-log actions (exact strings): `"Booking modified — paid difference"`, `"Booking modified — difference refunded"`.
- All new Mini App text goes in both EN and KH message files (`app/(mini-app)/_i18n/messages`). `no-hardcoded-text.test.ts` must pass.
- UI: plain rows, bordered buttons, matching the spec's ASCII mockups.

## Review Focus

1. **Overlapping hours under KHQR** (5:00–6:00 → 5:00–7:00, same court): the customer must never lose 5–6, and no other customer can take it while the payment is open. → Task 5 test `keeps shared hours on the old booking until paid`.
2. **Retry after a failed/abandoned KHQR attempt**: the second attempt (also `modified_count = 1`) must not hit the unique index. → Task 1 SQL + Task 5 test `retry after failed attempt succeeds`.
3. **Old booking changed while the KHQR payment is open** (admin cancels A, or A started): when the payment arrives it must become credit, and the new row must not be `paid`. → Task 5 test `old booking no longer paid at settle → credit`.
4. **Cancel after a modify** refunds what was paid across the whole chain, not $0. → Task 6 tests.
5. **A double tap on Confirm / two tabs** must not create two new rows. → Task 4 test `second concurrent apply gets 409`.

---

## File map

| File | Change |
|---|---|
| `prisma/schema.prisma` | `Booking.referenceBookingId`, `modifiedCount`, self relation; `no` loses `@unique` |
| `prisma/migrations/20261112100000_booking_modify_v2/migration.sql` | new (columns, FK, index, partial unique index) |
| `prisma/schema.test.ts` | schema assertions |
| `lib/core/booking-versions.ts` | **new** — `ACTIVE_BOOKING_WHERE`, `bookingChainIdsTx`, `resolveActiveBookingId` |
| `lib/core/booking-modify.ts` | **new** — schema, eligibility, quote, apply, settle hook |
| `lib/core/coupon-rules.ts` | export `couponDiscount` (pure) |
| `lib/core/bookings.ts` | `modified` status, slotless list, read filters, chain refund |
| `lib/core/payments.ts` | call settle hook for modify payments |
| `lib/core/booking-list.ts`, `lib/core/reports.ts`, `lib/core/customers.ts` | active-version filter |
| `lib/core/booking-notice.ts` | `notifyBookingModified` |
| `app/api/customer/bookings/[id]/modify/route.ts`, `.../modify/quote/route.ts` | **new** |
| `app/api/customer/bookings/route.ts` | list fields `modifiedCount`, `canModify`, `modifyBlock`; old-id resolution |
| `app/(mini-app)/bookings/[id]/booking-detail-client.tsx` | Modify button |
| `app/(mini-app)/bookings/[id]/modify/*` | **new** — rebuilt from `git show 2e7478c^:'app/(mini-app)/bookings/[id]/modify/modify-client.tsx'` |
| `app/admin/(dashboard)/bookings/booking-detail-dialog.tsx` | version history, `modified` pill |

Reference for the removed v1 code (structure only — its data model is gone): `git show 2e7478c^:lib/core/booking-modifications.ts` and its tests.

---

### Task 1: Schema, migration, `modified` status

**Files:**
- Modify: `prisma/schema.prisma:544-603`, `lib/core/bookings.ts:29-37,1069`
- Create: `prisma/migrations/20261112100000_booking_modify_v2/migration.sql`
- Test: `prisma/schema.test.ts`, `lib/core/bookings.test.ts`

**Interfaces:**
- Produces: `Booking.referenceBookingId: bigint | null`, `Booking.modifiedCount: number`, relations `referenceBooking` / `modifications`; `BOOKING_STATUSES` includes `"modified"`; `SLOTLESS_BOOKING_STATUSES` includes `"modified"`.

- [ ] **Step 1: Write failing tests**

```ts
// prisma/schema.test.ts
describe("Booking modify v2 columns", () => {
  it("has referenceBookingId as nullable BigInt and modifiedCount default 0", () => {
    expect(fieldLine("Booking", "referenceBookingId")).toMatch(/BigInt\?\s+@map\("reference_booking_id"\)/);
    expect(fieldLine("Booking", "modifiedCount")).toMatch(/Int\s+@default\(0\)\s+@map\("modified_count"\)/);
  });
  it("no is no longer unique on its own (partial index lives in SQL)", () => {
    expect(fieldLine("Booking", "no")).not.toContain("@unique");
  });
});
// lib/core/bookings.test.ts
it("BOOKING_STATUSES includes modified", () => {
  expect(BOOKING_STATUSES).toContain("modified");
});
it("withBookingNo retries on the bookings_no_version_key conflict", async () => {
  // first create throws P2002 with meta.target "bookings_no_version_key", second succeeds
  // → createCustomerBooking resolves and nextBookingNo was read twice
});
```

- [ ] **Step 2: Run, expect FAIL** — `pnpm vitest run prisma/schema.test.ts lib/core/bookings.test.ts`

- [ ] **Step 3: Implement**
  - Schema: `no String @db.VarChar(255)` (drop `@unique`), add `@@index([no])`, and:
    ```prisma
    referenceBookingId BigInt?   @map("reference_booking_id")
    referenceBooking   Booking?  @relation("BookingModifications", fields: [referenceBookingId], references: [id])
    modifications      Booking[] @relation("BookingModifications")
    modifiedCount      Int       @default(0) @map("modified_count")
    @@index([referenceBookingId])
    ```
  - `pnpm prisma migrate dev --create-only --name booking_modify_v2`, then append to the generated SQL:
    ```sql
    CREATE UNIQUE INDEX "bookings_no_version_key"
      ON "bookings" ("no", "modified_count") WHERE "status" <> 'failed';
    ```
    Confirm the generated part drops `bookings_no_key`, then `pnpm prisma migrate dev`.
  - Add `"modified"` to `BOOKING_STATUSES` and `SLOTLESS_BOOKING_STATUSES`.
  - `isBookingNoConflict` already matches any target containing `"no"`. Keep it and cover it with the test above.

- [ ] **Step 4: Drift check (decides the fallback).** Run `pnpm prisma migrate dev --create-only --name drift_probe`.
  Expected: "Already in sync" / an empty migration. Delete the probe folder.
  **If it tries to `DROP INDEX "bookings_no_version_key"`:** stop and switch to the spec's fallback: `@@unique([no, modifiedCount])` in the schema, plus Task 5's failure path renames a failed attempt's `no` to `` `${no}-F${id}` ``. Tell the user which one was used.

- [ ] **Step 5: Run tests, expect PASS.** Also `pnpm vitest run` (whole suite) and `pnpm lint`.

- [ ] **Step 6: Leave uncommitted.** Tell the user to restart `pnpm dev`.

---

### Task 2: Active-version filter on every read

**Files:**
- Create: `lib/core/booking-versions.ts`, `lib/core/booking-versions.test.ts`
- Modify: `lib/core/bookings.ts` (`listCustomerBookings` :861, `listCustomerBookingsInScope` :883, `listBookings` :982), `lib/core/booking-list.ts` (`bookingListBaseWhere` :56 and the total `count()` at :165), `lib/core/reports.ts:61` (customer booking report), `lib/core/customers.ts` (`_count.bookings` at :47 and :232)

**Interfaces:**
- Produces:
  - `ACTIVE_BOOKING_WHERE: Prisma.BookingWhereInput` = `{ status: { not: "modified" }, NOT: { referenceBookingId: { not: null }, status: { in: ["pending", "failed"] } } }` (hides replaced rows, failed attempts and in-flight attempts; the old row stays visible while a KHQR change is being paid)
  - `isActiveVersion(b: { status: string; referenceBookingId: bigint | null }): boolean`
  - `bookingChainIdsTx(tx: Prisma.TransactionClient, bookingId: bigint): Promise<bigint[]>` — all rows with the same `no` and `customerId`, excluding `failed`
  - `resolveActiveBookingId(bookingId: bigint, customerId: bigint): Promise<bigint | null>` — for an old id, the active row of its chain

- [ ] **Step 1: Failing tests** in `booking-versions.test.ts`:
  - `isActiveVersion`: `{status:"modified"}` → false; `{status:"failed", referenceBookingId:1n}` → false; `{status:"pending", referenceBookingId:1n}` → false; `{status:"paid", referenceBookingId:1n}` → true; `{status:"cancelled", referenceBookingId:null}` → true.
  - `resolveActiveBookingId(A.id)` when A is `modified` and B (`paid`, ref A) exists → B.id; another customer's id → null.
  - Existing list tests (`bookings.test.ts`, `booking-list.test.ts`, `reports.test.ts`): assert that the `where` passed to Prisma contains `ACTIVE_BOOKING_WHERE` (via `AND`).

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the module and add `AND: [ACTIVE_BOOKING_WHERE]` at each read site above. In reports, filter the included `bookings` with the same `where`. In customers, use `_count: { select: { bookings: { where: ACTIVE_BOOKING_WHERE } } }`. `live-courts.ts` and `panels.ts` read by slot and stay unchanged (a `modified` row has no slots).
- [ ] **Step 4: Run** `pnpm vitest run`. Expect PASS.
- [ ] **Step 5: Leave uncommitted.**

---

### Task 3: Eligibility + quote

**Files:**
- Create: `lib/core/booking-modify.ts`, `lib/core/booking-modify.test.ts`
- Modify: `lib/core/coupon-rules.ts` (export the pure math)

**Interfaces:**
- Consumes: `priceBooking` (`bookings.ts:242`), `customerBookingInputSchema`, `CUSTOMER_CANCELLATION_WINDOW_HOURS`, `bookingSlotStartsAt`, `creditAllOrNothing`, `isActiveVersion`.
- Produces:
  - `couponDiscount(c: { discountType: string; discountValue: number }, subTotal: number): number` in `coupon-rules.ts`, and `evaluateCoupon` uses it.
  - `MAX_BOOKING_MODIFICATIONS = 2`
  - `modifyBookingInputSchema = customerBookingInputSchema.omit({ redeemCode: true }).extend({ payWith: z.enum(["credits","khqr"]).optional(), paymentOption: z.enum(["abapay_khqr","abapay_khqr_deeplink"]).optional() })`
  - `type ModifyBlock = "not_paid" | "not_mini_app" | "limit_reached" | "too_late" | "change_in_progress"`
  - `modifyBlockFor(b: { status; source; modifiedCount; startsAt: Date | null; hasOpenAttempt: boolean }, now: Date): ModifyBlock | null`
  - `quoteBookingModification(bookingId: bigint, customerId: bigint, input: ModifyBookingInput): Promise<ModifyQuote>` where
    `ModifyQuote = { subTotal; discount; newTotal; oldTotal; due; promoCode: string | null; creditBalance; creditCovers: boolean; changesLeft: number }`

- [ ] **Step 1: Failing tests**

```ts
describe("modifyBlockFor", () => {
  const start = new Date("2026-11-15T10:00:00Z"); // 5 PM Phnom Penh
  it("allows exactly 2h before", () =>
    expect(modifyBlockFor({ ...paid, startsAt: start }, new Date("2026-11-15T08:00:00Z"))).toBeNull());
  it("blocks 2h minus 1 minute", () =>
    expect(modifyBlockFor({ ...paid, startsAt: start }, new Date("2026-11-15T08:01:00Z"))).toBe("too_late"));
  it("blocks the 3rd change", () => expect(modifyBlockFor({ ...paid, modifiedCount: 2 }, now)).toBe("limit_reached"));
  it("blocks unpaid", () => expect(modifyBlockFor({ ...paid, status: "unpaid" }, now)).toBe("not_paid"));
  it("blocks a booking with an open KHQR attempt", () =>
    expect(modifyBlockFor({ ...paid, hasOpenAttempt: true }, now)).toBe("change_in_progress"));
});
describe("quoteBookingModification", () => {
  it("fixed $5 voucher: $30 session on a $15 booking → newTotal 25, due 10");
  it("percent 10% recalculated: subtotal 40 → discount 4");
  it("reapplies an expired/paused/used-up voucher (no validateCouponForBooking call)");
  it("cheaper: due is negative (-8)");
  it("refuses another branch's court → 422 'The branch can't be changed.'");
  it("refuses a new start under 2h away → 422 'Pick a time at least 2 hours from now.'");
  it("ignores the booking's own hours when checking availability");
  it("creditCovers false when balance < due");
});
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Load the booking with slots, coupon and court. Use 404 when the booking isn't the customer's or `!isActiveVersion`. Throw `BookingError(message, 409)` for blocks, with the exact messages:
  - `too_late` → `"Changes close 2 hours before the session. Call the front desk."`
  - `limit_reached` → `"This booking was already changed 2 times."`
  - `change_in_progress` → `"A change is already being paid."`
  - `not_paid` / `not_mini_app` → `"Only a paid Mini App booking can be changed."`

  The availability check excludes `bookingSlot.bookingId = this.id`. `due = roundToCents(newTotal − oldTotal)`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Leave uncommitted.**

---

### Task 4: Apply now — same price, cheaper, more by Credit

**Files:**
- Modify: `lib/core/booking-modify.ts`, `lib/core/booking-modify.test.ts`

**Interfaces:**
- Consumes: Task 3 quote, `debitCustomerCreditTx`, `refundCustomerCreditTx` (`customers.ts:285,323`), `BOOKING_TRANSACTION_OPTIONS`.
- Produces:
  - `modifyCustomerBooking(bookingId: bigint, customerId: bigint, input: ModifyBookingInput): Promise<ModifyResult>`
    `ModifyResult = { status: "applied"; bookingId: bigint; due: number; refunded: number; debited: number } | { status: "pending"; bookingId: bigint; due: number; payment: { tranId: string; expiresAt: Date } }` (pending comes from Task 5)
  - `finalizeModificationTx(tx, old: { id: bigint; modifiedCount: number }, newBookingId: bigint, newDiscount: number): Promise<void>` — marks old `paid → modified` (conditional on `status: "paid"` and `modifiedCount`; 0 rows → `BookingError("This booking was changed in the meantime.", 409)`), deletes old slots, deactivates old coupon redemption, creates the new one. Used by Task 5.

- [ ] **Step 1: Failing tests**
  - `same price`: one transaction; old `updateMany` → `modified`; new `booking.create` with `no` = old.no, `referenceBookingId` = old.id, `modifiedCount` = old+1, `status: "paid"`, `source: "mini_app"`, same `branchId`/`couponId`; slots created; no ledger write.
  - `cheaper (due -8)`: `refundCustomerCreditTx(…, 8, { action: "Booking modified — difference refunded", bookingId: new.id })`; returns `refunded: 8`.
  - `more by credits (due 10)`: `debitCustomerCreditTx(…, 10, { action: "Booking modified — paid difference", bookingId: new.id })`.
  - `more by credits, short balance`: `InsufficientCreditError` → 422 `"Not enough credits balance"`, transaction rolled back (old untouched).
  - `due > 0 without payWith` → 422 `"Choose how to pay."`
  - `second concurrent apply gets 409`: old `updateMany` returns `{count: 0}` → 409, no new row.
  - `coupon`: old redemption `updateMany({ where: { bookingId: old.id }, data: { isActive: false } })`; new `couponRedemption.create` with the new discount.
  - `paymentMethodId`: copies the old row's, except old `credits` + pay more by credits → `credits`; old `khqr` → stays `khqr`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Re-run the quote inside the transaction. Order inside the tx:
  1. Create the new booking row (no slots yet; `(no, modifiedCount+1)` doesn't collide with the old row).
  2. `finalizeModificationTx` (claims old, deletes old slots, moves the coupon).
  3. Insert the new slots (the old ones are gone now, so overlapping hours don't collide).
  4. Ledger.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Leave uncommitted.**

---

### Task 5: Pay more by KHQR — hold, settle, fail

**Files:**
- Modify: `lib/core/booking-modify.ts`, `lib/core/payments.ts` (`createBookingPayment` :302 gains `attributes`; `settlePayment` booking branch :676), tests in `lib/core/booking-modify.test.ts` and `lib/core/payments.test.ts`

**Interfaces:**
- Consumes: `createBookingPayment`, `expireBookingHoldTx` (`payments.ts:977`), `finalizeModificationTx`.
- Produces:
  - `type SharedSlot = { courtId: string; slotDate: string; hour: string; rate: number; amount: number; trainerId: string | null }`
  - `createBookingPayment(booking, input & { attributes?: Prisma.InputJsonValue }, customerId)`
  - `settleModificationTx(tx, payment: { id: bigint; bookingId: bigint; attributes: unknown; customerId: bigint; amount: number }): Promise<"applied" | "credited">` — called by `settlePayment` after the booking claim succeeds, when the booking has `referenceBookingId`.

- [ ] **Step 1: Failing tests**
  - `keeps shared hours on the old booking until paid`: old 17:00–18:00, new 17:00–19:00 same court → new `pending` row gets slots only for 18:00, 18:30. Payment `attributes.sharedSlots` holds 17:00 and 17:30 with the **new** rate/amount. Old row: no writes.
  - `different court → no shared slots`: all new hours on the new row, `sharedSlots: []`.
  - `settle applies the change`: `settlePayment` on that payment → new `pending→paid`, then `settleModificationTx` → `finalizeModificationTx` (old → `modified`, old slots deleted), shared slots inserted for the new booking, coupon moved. Returns `"applied"`.
  - `old booking no longer paid at settle → credit`: old `updateMany` count 0 → revert the new row to `pending`, then `expireBookingHoldTx(new)`, then `topUpCustomerCreditTx(amount, CREDITED_ACTION_NOTHING_TO_APPLY)`. Returns `"credited"`. Mirrors the balance-spent branch at `payments.ts:690-750`.
  - `abandon/timeout`: existing `expireBookingHoldTx` on the new row → `failed`, extra slots freed, old untouched (assert there's no write to the old id).
  - `retry after failed attempt succeeds`: with a `failed` row (ref A, count 1), a new attempt creates another count-1 row (the mocked create is not refused; real-DB check in Task 9).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** In `modifyCustomerBooking`, when `due > 0 && payWith === "khqr"`, use one transaction to create the pending row with only the non-shared slots ("shared" = same `courtId`, `slotDate` and `hour` as an old slot). Outside the transaction, call `createBookingPayment({ ...newRow }, { paymentOption, amount: due, attributes: { modify: { sharedSlots } } }, customerId)` and return `{ status: "pending", … }`. In `settlePayment`, after `claimedBooking.count > 0`, read the booking's `referenceBookingId`; if set, `return` the result of `settleModificationTx` with `settledAs: "booking"` (applied) or `"credit"` (credited).
- [ ] **Step 4: Run** `pnpm vitest run lib/core`. Expect PASS, including all existing payments tests.
- [ ] **Step 5: Leave uncommitted.**

---

### Task 6: Refund on cancel counts the whole chain

**Files:**
- Modify: `lib/core/bookings.ts:1662-1693` (`cancelRefundAmountTx`), test `lib/core/bookings.test.ts`

**Interfaces:**
- Consumes: `bookingChainIdsTx` (Task 2).

- [ ] **Step 1: Failing tests** (`refundAmountForCancellation` stays unchanged):
  - A $15 KHQR → B $25 (+$10 KHQR): cancel B refunds **25**.
  - A $15 credit → B $7 (cheaper, +$8 back): ledger net −7 → refunds **7**.
  - A $15 KHQR → B $7: ledger +8, bank 15 → refunds **7** (cap at total).
  - A booking with no modifications: same results as today (existing tests unchanged).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** `ids = await bookingChainIdsTx(tx, id)`.
  - `creditPaid` = the sum of **all** ledger `amount`s with `bookingId in ids`, or null if there are none.
  - ABA = the sum of `confirmed` `booking` payments with `bookingId in ids` (`findMany`, not `findFirst`).
  - Keep `counterPaidTx` as is.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Leave uncommitted.**

---

### Task 7: API routes + list fields + notices

**Files:**
- Create: `app/api/customer/bookings/[id]/modify/route.ts`, `app/api/customer/bookings/[id]/modify/quote/route.ts`, `…/modify/route.test.ts`
- Modify: `app/api/customer/bookings/route.ts` (`toCustomerBooking` :79), `lib/core/booking-notice.ts`, `lib/core/booking-notice.test.ts`

**Interfaces:**
- Consumes: `quoteBookingModification`, `modifyCustomerBooking`, `modifyBlockFor`, `resolveActiveBookingId`.
- Produces:
  - `POST /api/customer/bookings/[id]/modify/quote` body `ModifyBookingInput` → `ModifyQuote`
  - `POST /api/customer/bookings/[id]/modify` body `ModifyBookingInput` →
    - applied: `{ status: "applied", bookingId, due, refunded }`
    - pending: `{ status: "pending", bookingId, due, payment: { tranId, expiresAt } }`
  - The list item gains `modifiedCount: number`, `changesLeft: number`, `modifyBlock: ModifyBlock | null`, `referenceBookingId: string | null`.
  - `notifyBookingModified(newBookingId: bigint): Promise<void>` — the customer DM and the branch group get `"BOOKING MODIFIED"` with `change n of 2`, old → new court/date/hours, and `Paid $x` / `$x back to credit`. Never throws (same pattern as `notifyBookingConfirmed`).
- [ ] **Step 1: Failing tests:**
  - route: 401 without a session; 400 on a bad body; `BookingError` → its status + `{ error }`; applied calls `notifyBookingModified`; pending does not (settle does).
  - notice: format snapshot for the cheaper and pay-more cases.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Copy the shape of the v1 route (`git show 2e7478c^:app/api/customer/bookings/[id]/modify/route.ts`), check `RouteContext` usage against the Next 16 docs, and call `notifyBookingModified` after `settleModificationTx` returns `"applied"` (in `settlePayment`'s after-commit notice block). Make `GET` with an old id return the active row (`resolveActiveBookingId`).
- [ ] **Step 4: Run** `pnpm vitest run`. Expect PASS.
- [ ] **Step 5: Leave uncommitted.**

---

### Task 8: Mini App UI (EN + KH)

**Files:**
- Modify: `app/(mini-app)/bookings/[id]/booking-detail-client.tsx`, `app/(mini-app)/_i18n/messages/*`
- Create: `app/(mini-app)/bookings/[id]/modify/page.tsx`, `modify-client.tsx`, `modify-skeletons.tsx`

**Interfaces:**
- Consumes: Task 7 routes and list fields, `AbaCheckout` (`_components/aba-checkout.tsx`), `PaymentMethodCard`, `SummaryRow`.

- [ ] **Step 1: Restore v1 as the base:** `git show '2e7478c^:app/(mini-app)/bookings/[id]/modify/modify-client.tsx' > …/modify-client.tsx` (and the page and skeletons). Then adapt it to the new response shapes and remove any `booking_modifications` usage.
- [ ] **Step 2: Detail screen:**
  - Show the bordered `✎ Modify` button next to Cancel when `modifyBlock === null`, with "`{changesLeft}` changes left" under it.
  - When blocked, show one grey line: `too_late` → "Changes close 2 hours before the session"; `limit_reached` → "Already changed 2 times".
- [ ] **Step 3: Modify screen:** the booking pickers start from the current court/date/hours/people/trainer, with the branch locked. The summary drawer has exactly these rows: Subtotal, Promo · CODE, New total, Already paid, then **To pay $x** + Pay with (Credit | KHQR) + `[Pay $x]`, or **Back to credit $x** / **Nothing to pay** + `[Confirm change]`. The new start must be ≥ 2h away (disable earlier slots).
- [ ] **Step 4: Pay paths:**
  - Credit, cheaper or same → POST → toast → back to the detail page of the new id.
  - KHQR → `AbaCheckout` with the returned `tranId`. Closing it calls the existing `/abandon`; the old booking is unchanged.
  - Short balance → inline "Not enough credits balance" under Credit (same as a new booking).
- [ ] **Step 5: i18n:** add every string to EN + KH. Run `pnpm vitest run app/(mini-app)/_i18n`. Expect PASS (`no-hardcoded-text`). Flag the new KH strings for the user's Khmer sign-off.
- [ ] **Step 6:** `pnpm lint && pnpm vitest run`. Expect PASS. Leave uncommitted.

---

### Task 9: Admin view + real-flow verification

**Files:**
- Modify: `app/admin/(dashboard)/bookings/booking-detail-dialog.tsx`, the admin status pill/filter for `modified`, `lib/core/bookings.ts` `getBooking` (:1011) to include the chain (`bookingChainIdsTx` rows, oldest first: no., status, court, date/hours, total, createdAt)

- [ ] **Step 1: Failing test** in `bookings.get-booking.test.ts`: `getBooking(B)` returns `versions` = [A (modified), B (paid)].
- [ ] **Step 2: Implement.**
  - Add a "Versions" section to the dialog: plain rows, the current one marked.
  - Show a `modified` status pill in neutral grey.
  - Hide Edit/Cancel on a `modified` row, and refuse server-side: `updateBooking` and `cancelBooking` on a `modified` row → `BookingError("This booking was replaced by a change.", 409)`.
- [ ] **Step 3: Run** `pnpm vitest run && pnpm lint`. Expect PASS.
- [ ] **Step 4: Real flow** (ask the user to restart `pnpm dev`; phone via ngrok, inspector at 127.0.0.1:4040). On the dev DB:
  1. Modify a paid booking to a pricier slot with KHQR.
  2. Leave the app and come back.
  3. Modify again, cheaper → credit.
  4. Check that the 3rd change is refused.
  5. Cancel → refund.

  After each step, check in the DB: rows share `no`, `reference_booking_id` chain, `modified_count` 0/1/2, old rows `modified` with no slots, ledger/payments, a failed attempt followed by a successful retry, and that the branch group got the notice. Report exactly what was checked on a device and what was only unit-tested.
- [ ] **Step 5: Leave uncommitted.** Summarise the changed files for the user's review.
