# Modify = Cancel + New Booking (same number) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Applying a Mini App booking change sets the old booking to `cancelled` and creates a new booking with the same number that points back to it, carrying the paid amount over; the extra amount is paid by the customer's pick of Credit or KHQR.

**Architecture:** `applyModificationTx` (lib/core/booking-modifications.ts) stops editing the booking in place: it claims the old row (`paid` → `cancelled`, reason "Modified by customer"), releases its slots, inserts a new `paid` booking (`modifiedFromId`, same `no`, count + 1) with carried / credits / khqr allocations, moves the difference's ABA payment and coupon redemption to it, and records `newBookingId` on the modification. `bookings.no` becomes unique together with `modification_count`. A booking is "replaced" when another row's `modifiedFromId` points at it; readers (Mini App list, admin, report, refund, notices) use that.

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` before touching routes/pages — see AGENTS.md), Prisma 6 + Postgres (Supabase), Vitest (mocked-Prisma style), lodash-es, pnpm.

**Spec:** `docs/superpowers/specs/2026-10-16-modify-as-new-booking-design.md`

**Reference (not to apply blindly):** `git stash@{0}` "modify-as-new-booking (discarded 2026-10-02)" holds an earlier build of the same idea with a `modified` status. It is 81 commits behind; read it with `git show stash@{0}:<path>` for ideas, never `git stash pop`.

## Global Constraints

- **Never commit.** Skip every commit step; leave all changes uncommitted for the user to review (user rule, 2026-10-16).
- Old booking after a change: `status = "cancelled"`, `cancelReason = "Modified by customer"` (constant `MODIFIED_CANCEL_REASON`). No new booking status.
- New booking keeps the **same `no`**; `@@unique([no, modificationCount])` replaces `no @unique`. No change label — the number is shown as is everywhere.
- Payment method for the carried amount: code `"carried"`, name `"Carried from earlier booking"`, channel `"system"` (constant `CARRIED_METHOD_CODE`). Never shown to the customer as a way they paid.
- The old booking row is never edited except `status`, `cancelReason` (its slots deleted, its coupon redemption deactivated). Its payments and allocations stay untouched — its KHQR payment stays `paid`/`confirmed`.
- Rules unchanged: 2-change cap (`MAX_BOOKING_MODIFICATIONS = 2`), 2-hour window, Mini App bookings only (`createdBy == null`).
- Pay more: customer picks `payWith: "credits" | "khqr"`; Credit only when the balance covers the whole amount due; no split.
- No backfill of changes applied before this release.
- Commands: one file `pnpm vitest run <file>`; suite `pnpm test`; types `pnpm tsc --noEmit`; lint `pnpm lint`.
- Dev DB has migration drift (`migrate dev` wants a reset). Do **not** run `prisma migrate dev` or `migrate reset`; write the migration by hand and apply with `prisma migrate deploy` (Task 1). Ask the user before anything destructive.

## Review Focus

1. **Booking number after a change** — the newest row can be a replacement carrying an old number; the next new booking must still get the next unused number (Task 1 test).
2. **Fully-discounted booking (old total $0)** — no zero-amount carried allocation; allocations still sum to the new total (Task 3 test).
3. **Second change on the replacement** — eligibility reads count 1 from the new row, the apply creates a third row with count 2, a third request is refused (Task 3 test).
4. **Opening the old booking id in the Mini App** (Telegram link, the modify screen after its booking was replaced) — resolves to the current booking, never "can't be found" (Task 7 route test + Task 8 redirect).
5. **Admin saving a replaced booking from the drawer** — 409, nothing written; today saving a cancelled booking reopens it and would double-book (Task 5 test).

---

## File Structure

| File | Change |
|---|---|
| `prisma/schema.prisma` | Booking: `modifiedFromId` self relation, `@@unique([no, modificationCount])`, named modification relations. BookingModification: `newBookingId`. |
| `prisma/migrations/20261016100000_modify_as_new_booking/migration.sql` | Hand-written; adds `carried` payment method. |
| `prisma/seed.ts`, `prisma/schema.test.ts` | `carried` method; uniqueness test. |
| `lib/core/bookings.ts` | `CARRIED_METHOD_CODE`, `MODIFIED_CANCEL_REASON`, `nextBookingNo` filter, `updateBooking` guard, `bookingChainIds`, `getBooking` chain history + `replacedBy`, carried in `cancelRefundAmountTx`, `listBookings` includes `modifiedTo`. |
| `lib/core/booking-modifications.ts` | `payWith`, apply as new booking. |
| `app/api/customer/bookings/[id]/modify/route.ts` | Pass `payWith`, return `newBookingId`. |
| `lib/core/booking-notice.ts`, `lib/core/refund-notice.ts` | Read `newBooking`. |
| `lib/core/reports.ts` | Skip replaced rows. |
| `lib/core/booking-chain.ts` (new) | Pure chain helper. |
| `app/api/customer/bookings/route.ts` | Hide replaced, `replaced` map, chain money. |
| `app/(mini-app)/_components/payment-method-card.tsx` (new) | Credit / ABA KHQR card shared by booking + modify. |
| `app/(mini-app)/_lib/modify-booking.ts` | Split from the pick; simpler price rows. |
| `app/(mini-app)/bookings/[id]/modify/modify-client.tsx`, `.../[id]/booking-detail-client.tsx`, `book/book-client.tsx` | Picker on modify, old-id resolution, use shared card. |
| `app/admin/(dashboard)/bookings/booking-detail-dialog.tsx`, `bookings-client.tsx` | "Replaced by change", no Edit on replaced. |

---

### Task 1: Data model, migration, constants, booking number

**Files:**
- Modify: `prisma/schema.prisma` (model Booking ~line 492–552, model BookingModification ~701–729)
- Create: `prisma/migrations/20261016100000_modify_as_new_booking/migration.sql`
- Modify: `prisma/seed.ts:154-163`
- Modify: `lib/core/bookings.ts` (near `WALKIN_CREDIT_METHOD_CODE` ~line 100; `nextBookingNo` ~line 915)
- Test: `prisma/schema.test.ts`, `lib/core/bookings.test.ts`

**Interfaces:**
- Produces: Prisma fields `Booking.modifiedFromId: bigint | null`, relations `Booking.modifiedFrom`, `Booking.modifiedTo`, `Booking.modificationResult`; `BookingModification.newBookingId: bigint | null`, relation `BookingModification.newBooking`; `Booking.modifications` now uses relation name `"ModificationRequests"`. Exports from `lib/core/bookings.ts`: `CARRIED_METHOD_CODE = "carried"`, `MODIFIED_CANCEL_REASON = "Modified by customer"`.

- [ ] **Step 1: Failing schema test** — append to `prisma/schema.test.ts`:

```ts
/**
 * Modify = cancel + new booking (2026-10-16): a change keeps the booking
 * number, so the old row and its replacement share `no`. They differ in
 * `modificationCount` (0, 1, 2), which is what makes the pair unique.
 */
describe("Booking number uniqueness", () => {
  it("is unique together with modificationCount, not alone", () => {
    expect(fieldLine("Booking", "no")).not.toContain("@unique");
    const body = schema.split("model Booking {")[1]?.split("\n}")[0] ?? "";
    expect(body).toContain("@@unique([no, modificationCount])");
  });

  it("links a replacement to the booking it replaced, at most once", () => {
    expect(fieldLine("Booking", "modifiedFromId")).toContain("@unique");
    expect(fieldLine("BookingModification", "newBookingId")).toContain("@unique");
  });
});
```

- [ ] **Step 2: Run — expect FAIL**

Run: `pnpm vitest run prisma/schema.test.ts`
Expected: FAIL (`no` still `@unique`; `modifiedFromId` not found).

- [ ] **Step 3: Edit the schema.** In `model Booking` remove `@unique` from `no`:

```prisma
  no               String         @db.VarChar(255)
```

Replace the block from `// Customer modifications (Mini App, 2026-09-26)` to `@@map("bookings")` with:

```prisma
  // Customer modifications (Mini App, 2026-09-26): how many were applied —
  // capped at 2 — and the request history behind them.
  modificationCount  Int                        @default(0) @map("modification_count") @db.SmallInt
  modifications      BookingModification[]      @relation("ModificationRequests")
  // Modify = cancel + new booking (2026-10-16): a change cancels this row and
  // inserts a replacement with the same `no` pointing back here. One
  // replacement at most, so a chain is a straight line.
  modifiedFromId     BigInt?                    @unique @map("modified_from_id")
  modifiedFrom       Booking?                   @relation("BookingChain", fields: [modifiedFromId], references: [id])
  modifiedTo         Booking?                   @relation("BookingChain")
  modificationResult BookingModification?       @relation("ModificationResult")
  paymentAllocations BookingPaymentAllocation[]
  couponRedemptions  CouponRedemption[]
  creditHistoryLogs  CreditHistoryLog[]

  // The rows of one chain share `no` and differ in count (0, 1, 2).
  @@unique([no, modificationCount])
  @@map("bookings")
```

In `model BookingModification` change the relation line:

```prisma
  booking          Booking   @relation("ModificationRequests", fields: [bookingId], references: [id])
```

and after `appliedAt`:

```prisma
  /// The booking this change produced (2026-10-16); null until applied.
  newBookingId     BigInt?   @unique @map("new_booking_id")
  newBooking       Booking?  @relation("ModificationResult", fields: [newBookingId], references: [id])
```

- [ ] **Step 4: Write the migration by hand** — `prisma/migrations/20261016100000_modify_as_new_booking/migration.sql`:

```sql
-- Modify = cancel + new booking (2026-10-16): a change cancels the old
-- booking and inserts a replacement with the same number. `no` is unique
-- together with modification_count (0, 1, 2 along a chain).

-- DropIndex
DROP INDEX "bookings_no_key";

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN "modified_from_id" BIGINT;

-- AlterTable
ALTER TABLE "booking_modifications" ADD COLUMN "new_booking_id" BIGINT;

-- CreateIndex
CREATE UNIQUE INDEX "bookings_modified_from_id_key" ON "bookings"("modified_from_id");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_no_modification_count_key" ON "bookings"("no", "modification_count");

-- CreateIndex
CREATE UNIQUE INDEX "booking_modifications_new_booking_id_key" ON "booking_modifications"("new_booking_id");

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_modified_from_id_fkey" FOREIGN KEY ("modified_from_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_modifications" ADD CONSTRAINT "booking_modifications_new_booking_id_fkey" FOREIGN KEY ("new_booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The carried-over paid amount on a replacement booking is allocated
-- against this method.
INSERT INTO "payment_methods" ("uuid", "name", "code", "channel", "is_active")
VALUES (gen_random_uuid(), 'Carried from earlier booking', 'carried', 'system', true)
ON CONFLICT ("code") DO NOTHING;
```

Check the names against the live DB: `pnpm prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script` prints the SQL Prisma would run to reach the new schema (it may also list unrelated drift — ignore that). Its index/FK names for these changes must match the SQL above; fix the file if they differ.

Apply: `pnpm prisma migrate deploy && pnpm prisma generate`
Expected: "1 migration applied"; client regenerated. If `deploy` refuses, stop and report to the user — do not reset.

- [ ] **Step 5: Seed** — in `prisma/seed.ts` add to `PAYMENT_METHODS` after Credits:

```ts
    // The paid amount a changed booking carries over to its replacement
    // (2026-10-16) — not new money, so reports must not count it as such.
    { name: "Carried from earlier booking", code: "carried", channel: "system" },
```

- [ ] **Step 6: Constants** — in `lib/core/bookings.ts`, after `WALKIN_CREDIT_METHOD_CODE`:

```ts
/** Allocation method for the amount a changed booking carries over to its
 *  replacement (2026-10-16). */
export const CARRIED_METHOD_CODE = "carried" as const;

/** `cancel_reason` on a booking a customer change replaced (2026-10-16) —
 *  stored as text like the Mini App's own cancel reasons. */
export const MODIFIED_CANCEL_REASON = "Modified by customer";
```

- [ ] **Step 7: Failing number test** — append to `lib/core/bookings.test.ts` (look at the existing "credits path" describe near line 271 for how `createCustomerBooking` is called with `INPUT`; copy that call):

```ts
/* Modify = cancel + new booking (2026-10-16): a replacement reuses an old
 * number and can be the newest row, so the series is read off original
 * bookings only. */
describe("nextBookingNo — skips replacement bookings", () => {
  beforeEach(resetMocks);

  it("reads the latest number from bookings that aren't replacements", async () => {
    await createCustomerBooking(BigInt(7), INPUT);

    expect(bookingFindFirstMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { no: { startsWith: "GSC-" }, modifiedFromId: null },
      }),
    );
  });
});
```

Run: `pnpm vitest run lib/core/bookings.test.ts -t "nextBookingNo"` → FAIL.

- [ ] **Step 8: Implement** — `nextBookingNo` where clause:

```ts
    // Replacements (customer changes, 2026-10-16) reuse an older number and
    // can be the newest row — reading one would hand out a taken number.
    where: { no: { startsWith: `${BOOKING_NO_PREFIX}-` }, modifiedFromId: null },
```

- [ ] **Step 9: Run — expect PASS**

Run: `pnpm vitest run prisma/schema.test.ts lib/core/bookings.test.ts && pnpm tsc --noEmit`
Expected: PASS.

- [ ] **Step 10: No commit** (user rule).

---

### Task 2: Customer picks Credit or KHQR for the amount due

**Files:**
- Modify: `lib/core/booking-modifications.ts` (`modifyBookingInputSchema`, `prepareModification`, `quoteModification`, `requestModification`)
- Modify: `app/api/customer/bookings/[id]/modify/route.ts` (nothing to change in parsing — the schema carries `payWith`; confirm)
- Test: `lib/core/booking-modifications.test.ts`, `lib/core/booking-modifications.apply.test.ts` (requestModification describe)

**Interfaces:**
- Consumes: `PayWith` type from `lib/core/payment-split.ts` (`"credits" | "khqr"`).
- Produces: `modifyBookingInputSchema` gains `payWith?: "credits" | "khqr"`. `prepareModification(bookingId, customerId, input: Pick<ModifyBookingInput, "courtId" | "date" | "hours" | "payWith">, now)` sets `creditApplied`/`bankDue` from `payWith`. `quoteModification` returns `{ oldTotal, newSubTotal, newDiscountTotal, newTotal, difference, creditBalance, modificationsLeft }` (no `creditApplied`/`bankDue`).

- [ ] **Step 1: Failing tests.** In `lib/core/booking-modifications.test.ts` replace "takes credit first and bills the rest when it costs more" with:

```ts
  it("quotes the amount due and the balance, no split", async () => {
    mocks.priceMock.mockResolvedValue({ subTotal: 36, slots: [] });
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 5 });

    const q = await quoteModification(BigInt(101), BigInt(7), INPUT, now);

    expect(q).toMatchObject({ newTotal: 36, difference: 12, creditBalance: 5 });
    expect(q).not.toHaveProperty("creditApplied");
    expect(q).not.toHaveProperty("bankDue");
  });
```

and in "refunds the difference when the new session is cheaper" drop `creditApplied: 0, bankDue: 0` from the expectation.

In `lib/core/booking-modifications.apply.test.ts` (`requestModification` describe) replace "applies at once when credit covers the extra" and "opens an ABA checkout for what credit doesn't cover…" with:

```ts
  it("applies at once with Credit when the balance covers the whole extra", async () => {
    mocks.priceMock.mockResolvedValue({ ...priced, subTotal: 30 });
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 10 });

    const r = await requestModification(BigInt(101), BigInt(7), { ...INPUT, payWith: "credits" }, now);

    expect(r).toMatchObject({ status: "applied", difference: 6, creditApplied: 6, refunded: 0 });
    expect(mocks.debitMock).toHaveBeenCalledWith(mocks.tx, BigInt(7), 6, expect.anything());
    expect(mocks.paymentMock).not.toHaveBeenCalled();
  });

  it("refuses Credit on a short balance, writing nothing (no split)", async () => {
    mocks.priceMock.mockResolvedValue({ ...priced, subTotal: 36 });
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 5 });

    await expect(
      requestModification(BigInt(101), BigInt(7), { ...INPUT, payWith: "credits" }, now),
    ).rejects.toMatchObject({ status: 422, message: "Not enough credits balance" });
    expect(mocks.transactionMock).not.toHaveBeenCalled();
    expect(mocks.paymentMock).not.toHaveBeenCalled();
  });

  it("bills the whole extra by KHQR and never touches credit, even with a balance", async () => {
    mocks.priceMock.mockResolvedValue({ ...priced, subTotal: 36 });
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 50 });
    const expiresAt = new Date("2026-09-26T02:10:00.000Z");
    mocks.paymentMock.mockImplementation(async (args: { record: (id: bigint) => Promise<unknown> }) => {
      await args.record(BigInt(555));
      return { tranId: "GSC-X", amount: 12, expiresAt, qrString: "qr" };
    });

    const r = await requestModification(
      BigInt(101),
      BigInt(7),
      { ...INPUT, payWith: "khqr", paymentOption: "abapay_khqr" },
      now,
    );

    expect(r).toMatchObject({ status: "pending", payment: { tranId: "GSC-X", amount: 12, expiresAt } });
    expect(mocks.paymentMock).toHaveBeenCalledWith(expect.objectContaining({ amount: 12 }));
    expect(mocks.modificationDb.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ paymentId: BigInt(555), creditApplied: 0, bankDue: 12, status: "pending" }),
    });
    expect(mocks.tx.booking.updateMany).not.toHaveBeenCalled();
    expect(mocks.debitMock).not.toHaveBeenCalled();
  });

  it("asks how to pay when the change costs more and no pick was sent", async () => {
    mocks.priceMock.mockResolvedValue({ ...priced, subTotal: 36 });

    await expect(requestModification(BigInt(101), BigInt(7), INPUT, now)).rejects.toMatchObject({
      status: 422,
      message: "Choose how to pay.",
    });
  });
```

In "409s when the credit was spent in the meantime" pass `{ ...INPUT, payWith: "credits" }`.

- [ ] **Step 2: Run — expect FAIL**

Run: `pnpm vitest run lib/core/booking-modifications.test.ts lib/core/booking-modifications.apply.test.ts`

- [ ] **Step 3: Implement.** Schema:

```ts
  paymentOption: z.enum(["abapay_khqr", "abapay_khqr_deeplink"]).optional(),
  // How the customer pays a pricier change (2026-10-16), as on a new booking:
  // Credit only if it covers the whole amount, else KHQR. Ignored when the
  // change costs the same or less.
  payWith: z.enum(["credits", "khqr"]).optional(),
```

`prepareModification` — widen `input` to `Pick<ModifyBookingInput, "courtId" | "date" | "hours" | "payWith">` and replace the credit-first block (from `const customer = …` to `const bankDue = …`) with:

```ts
  // The customer's pick decides the whole amount (2026-10-16) — no
  // credit-first split. Unpicked (the quote) leaves both at 0.
  const customer = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
  const creditBalance = roundToCents(Math.max(Number(customer.creditBalance), 0));
  const creditApplied = difference > 0 && input.payWith === "credits" ? difference : 0;
  const bankDue = difference > 0 && input.payWith === "khqr" ? difference : 0;
```

and add `creditBalance` to its returned object.

`quoteModification` returns:

```ts
  return {
    oldTotal: p.oldTotal,
    newSubTotal: p.newSubTotal,
    newDiscountTotal: p.newDiscountTotal,
    newTotal: p.newTotal,
    difference: p.difference,
    creditBalance: p.creditBalance,
    modificationsLeft: p.modificationsLeft,
  };
```

`requestModification`, right after `const p = await prepareModification(...)`:

```ts
  if (p.difference > 0 && !input.payWith) {
    throw new BookingError("Choose how to pay.", 422);
  }
  // Same words the Mini App shows under the Credit row on a new booking.
  if (p.creditApplied > 0 && p.creditBalance < p.creditApplied) {
    throw new BookingError("Not enough credits balance", 422);
  }
```

Update the doc comment of `requestModification`: "Cheaper, equal, or paid with Credit → applied now in one transaction. Paid with KHQR → a pending modification plus an ABA checkout for the whole extra; the booking is untouched until settlePayment applies it."

The route already parses with `modifyBookingInputSchema`, so `payWith` reaches `requestModification` and the quote route ignores it. In `app/api/customer/bookings/[id]/modify/route.test.ts`, add one case: posting `{ ...body, payWith: "khqr" }` passes `payWith: "khqr"` to `requestMock` (`expect(mocks.requestMock).toHaveBeenCalledWith(BigInt(…), BigInt(…), expect.objectContaining({ payWith: "khqr" }))` — copy the id values the file's other tests use).

- [ ] **Step 4: Run — expect PASS**

Run: `pnpm vitest run lib/core/booking-modifications.test.ts lib/core/booking-modifications.apply.test.ts "app/api/customer/bookings/[id]/modify" && pnpm tsc --noEmit`
`tsc` will flag the Mini App's `Quote` type use of `creditApplied`/`bankDue` from the quote — leave those errors for Task 8 only if they are in `app/(mini-app)`; everything under `lib/` and `app/api/` must be clean.

- [ ] **Step 5: No commit.**

---

### Task 3: Apply a change as cancel + new booking

**Files:**
- Modify: `lib/core/booking-modifications.ts` (`applyModificationTx`, `requestModification`, module doc)
- Modify: `app/api/customer/bookings/[id]/modify/route.ts` (no response change needed; `newBookingId` stays server-side — confirm the route doesn't spread `result` into JSON; it doesn't today)
- Test: `lib/core/booking-modifications.apply.test.ts`

**Interfaces:**
- Consumes: `CARRIED_METHOD_CODE`, `MODIFIED_CANCEL_REASON`, `WALKIN_CREDIT_METHOD_CODE` from `lib/core/bookings.ts`; Task 1 fields.
- Produces: `applyModificationTx(tx, mod, { debitCredit, now }): Promise<{ ok: true; newBookingId: bigint } | { ok: false; reason: string }>`; `requestModification`'s applied result gains `newBookingId: bigint`. `settlePayment` (lib/core/payments.ts:757) only reads `applied.ok` — no change there.

- [ ] **Step 1: Update the test harness.** Replace the hoisted `tx`:

```ts
  const tx = {
    booking: { findUnique: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    bookingModification: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    bookingSlot: { findFirst: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
    bookingPaymentAllocation: { create: vi.fn() },
    couponRedemption: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
    court: { findUnique: vi.fn() },
    courtSlotBlock: { findFirst: vi.fn() },
    payment: { update: vi.fn() },
    paymentMethod: { findUniqueOrThrow: vi.fn() },
  };
```

`booking()` fixture — add:

```ts
    no: "GSC-0042",
    branchId: BigInt(2),
    trainerId: null,
    couponId: null,
    paymentMethodId: BigInt(901),
    rateTier: "weekday",
    billedPeople: 1,
    source: "mini_app",
    internalNote: null,
```

`resetTx()` — remove the `couponRedemption.updateMany` line, add:

```ts
  mocks.tx.booking.create.mockResolvedValue({ id: BigInt(202) });
  mocks.tx.bookingPaymentAllocation.create.mockResolvedValue({});
  mocks.tx.couponRedemption.findFirst.mockResolvedValue(null);
  mocks.tx.payment.update.mockResolvedValue({});
  mocks.tx.paymentMethod.findUniqueOrThrow.mockImplementation(
    ({ where }: { where: { code: string } }) =>
      Promise.resolve({
        id: ({ carried: BigInt(903), credits: BigInt(900), khqr: BigInt(901) } as Record<string, bigint>)[where.code],
      }),
  );
```

Update the describe comment: "Applying a change (2026-10-16): one transaction cancels the booking, creates its replacement with the same number, and settles the difference."

- [ ] **Step 2: Replace the in-place tests** ("swaps the slots, updates the booking and counts the change", "refunds a cheaper change to credit", "debits the credit part of a pricier change", "makes the coupon redemption follow the kept discount") with:

```ts
  it("cancels the old booking and creates its replacement with the same number", async () => {
    await expect(apply()).resolves.toEqual({ ok: true, newBookingId: BigInt(202) });

    expect(mocks.tx.booking.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(101), status: "paid", modificationCount: 0 },
      data: { status: "cancelled", cancelReason: "Modified by customer" },
    });
    expect(mocks.tx.bookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: BigInt(101) } });
    expect(mocks.tx.booking.create).toHaveBeenCalledWith({
      data: {
        no: "GSC-0042",
        branchId: BigInt(2),
        customerId: BigInt(7),
        courtId: BigInt(5),
        trainerId: null,
        couponId: null,
        paymentMethodId: BigInt(901),
        pricingMode: "full_court",
        rateTier: "weekday",
        peopleCount: 1,
        billedPeople: 1,
        source: "mini_app",
        internalNote: null,
        subTotal: 16,
        discountTotal: 0,
        total: 16,
        status: "paid",
        modifiedFromId: BigInt(101),
        modificationCount: 1,
      },
    });
    expect(mocks.tx.bookingSlot.createMany).toHaveBeenCalledWith({
      data: [
        { bookingId: BigInt(202), courtSlotId: BigInt(31), courtId: BigInt(5), slotDate, hour: new Date("1970-01-01T18:00:00.000Z"), rate: 8, amount: 8 },
        { bookingId: BigInt(202), courtSlotId: BigInt(31), courtId: BigInt(5), slotDate, hour: new Date("1970-01-01T18:30:00.000Z"), rate: 8, amount: 8 },
      ],
    });
    expect(mocks.tx.bookingModification.update).toHaveBeenCalledWith({
      where: { id: BigInt(900) },
      data: { status: "applied", appliedAt: now, newBookingId: BigInt(202) },
    });
  });

  it("carries the new total over and refunds the rest of a cheaper change to credit", async () => {
    await apply();

    expect(mocks.tx.bookingPaymentAllocation.create).toHaveBeenCalledTimes(1);
    expect(mocks.tx.bookingPaymentAllocation.create).toHaveBeenCalledWith({
      data: { bookingId: BigInt(202), paymentMethodId: BigInt(903), couponId: null, amount: 16, status: "confirmed", isActive: true },
    });
    expect(mocks.refundMock).toHaveBeenCalledWith(mocks.tx, BigInt(7), 8, {
      action: "Booking modification refund",
      bookingId: BigInt(202),
    });
    expect(mocks.debitMock).not.toHaveBeenCalled();
  });

  // The user's example: $20 − $5 = $15 paid; $25 − $5 = $20 → $5 more.
  it("carries the old total and debits the extra when paid with Credit", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ subTotal: 20, discountTotal: 5, total: 15 }));

    await apply(modification({ oldTotal: 15, newSubTotal: 25, newDiscountTotal: 5, newTotal: 20, difference: 5, creditApplied: 5, bankDue: 0 }));

    const amounts = mocks.tx.bookingPaymentAllocation.create.mock.calls.map(
      ([a]: [{ data: { paymentMethodId: bigint; amount: number } }]) => [a.data.paymentMethodId, a.data.amount],
    );
    expect(amounts).toEqual([[BigInt(903), 15], [BigInt(900), 5]]);
    expect(mocks.debitMock).toHaveBeenCalledWith(mocks.tx, BigInt(7), 5, {
      action: "Booking modification",
      bookingId: BigInt(202),
    });
    expect(mocks.tx.payment.update).not.toHaveBeenCalled();
  });

  it("carries the old total and moves the KHQR payment to the replacement", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ subTotal: 20, discountTotal: 5, total: 15 }));

    await apply(
      modification({ oldTotal: 15, newSubTotal: 25, newDiscountTotal: 5, newTotal: 20, difference: 5, creditApplied: 0, bankDue: 5, paymentId: BigInt(77) }),
    );

    const amounts = mocks.tx.bookingPaymentAllocation.create.mock.calls.map(
      ([a]: [{ data: { paymentMethodId: bigint; amount: number } }]) => [a.data.paymentMethodId, a.data.amount],
    );
    expect(amounts).toEqual([[BigInt(903), 15], [BigInt(901), 5]]);
    expect(mocks.tx.payment.update).toHaveBeenCalledWith({
      where: { id: BigInt(77) },
      data: { bookingId: BigInt(202) },
    });
    expect(mocks.debitMock).not.toHaveBeenCalled();
  });

  // Review focus 2: a fully-discounted booking has nothing to carry.
  it("writes no zero-amount carried allocation when the old total was $0", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ subTotal: 24, discountTotal: 24, total: 0 }));

    await apply(modification({ oldTotal: 0, newSubTotal: 16, newDiscountTotal: 16, newTotal: 0, difference: 0 }));

    expect(mocks.tx.bookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("moves the coupon redemption to the replacement", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ couponId: BigInt(4), subTotal: 24, discountTotal: 10, total: 14 }));
    mocks.tx.couponRedemption.findFirst.mockResolvedValue({ id: BigInt(55), couponId: BigInt(4), customerId: BigInt(7) });

    await apply(modification({ newDiscountTotal: 8, newTotal: 8, difference: -6, oldTotal: 14 }));

    expect(mocks.tx.couponRedemption.update).toHaveBeenCalledWith({
      where: { id: BigInt(55) },
      data: { isActive: false },
    });
    expect(mocks.tx.couponRedemption.create).toHaveBeenCalledWith({
      data: { couponId: BigInt(4), bookingId: BigInt(202), customerId: BigInt(7), discountAmount: 8, isActive: true },
    });
  });

  // Review focus 3: the replacement carries the count, so the cap spans the chain.
  it("makes a second change from the replacement with count 2", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ id: BigInt(202), modificationCount: 1 }));

    await apply(modification({ bookingId: BigInt(202) }));

    expect(mocks.tx.booking.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ no: "GSC-0042", modifiedFromId: BigInt(202), modificationCount: 2 }),
    });
  });

  it("refuses a booking that is already cancelled (e.g. replaced)", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ status: "cancelled" }));

    expect((await apply()).ok).toBe(false);
    expect(mocks.tx.booking.create).not.toHaveBeenCalled();
  });
```

In "refuses without writing when the new time was taken" and "refuses when another apply won the booking first" add `expect(mocks.tx.booking.create).not.toHaveBeenCalled();`. In `requestModification` "applies a cheaper change at once and reports the refund" add `newBookingId: BigInt(202)` to the `toMatchObject`.

- [ ] **Step 3: Run — expect FAIL**

Run: `pnpm vitest run lib/core/booking-modifications.apply.test.ts`

- [ ] **Step 4: Implement.** Import `CARRIED_METHOD_CODE`, `MODIFIED_CANCEL_REASON`, `WALKIN_CREDIT_METHOD_CODE` from `@/lib/core/bookings` (same import block as `BookingError`). Module doc, add a line: "Applying a change cancels the booking and creates a replacement with the same number (2026-10-16, docs/superpowers/specs/2026-10-16-modify-as-new-booking-design.md)."

Change the `applyModificationTx` return type to `Promise<{ ok: true; newBookingId: bigint } | { ok: false; reason: string }>` and update its doc ("…by replacing the booking: the old row is cancelled as it was paid, a new row with the same number takes the session and the money."). Replace everything from `const claimed = await tx.booking.updateMany(` to the end of the function with:

```ts
  // Claimed on `modificationCount` (it acts as a version), so two applies
  // racing for one booking can't both win. The old row keeps everything it
  // was paid with — only its status and why.
  const claimed = await tx.booking.updateMany({
    where: { id: mod.bookingId, status: "paid", modificationCount: booking.modificationCount },
    data: { status: "cancelled", cancelReason: MODIFIED_CANCEL_REASON },
  });
  if (claimed.count === 0) {
    return { ok: false, reason: "This booking was changed again in the meantime." };
  }
  // Released before the replacement's slots go in, so moving within the
  // booking's own hours doesn't collide with itself.
  await tx.bookingSlot.deleteMany({ where: { bookingId: mod.bookingId } });

  const replacement = await tx.booking.create({
    data: {
      no: booking.no,
      // Written from the court so the copy can't drift (always the same
      // branch today — prepareModification refuses a move).
      branchId: court.branchId,
      customerId: booking.customerId,
      courtId: mod.courtId,
      trainerId: booking.trainerId,
      couponId: booking.couponId,
      paymentMethodId: booking.paymentMethodId,
      pricingMode: booking.pricingMode,
      rateTier: session.rateTier,
      peopleCount: booking.peopleCount,
      billedPeople: booking.billedPeople,
      source: booking.source,
      internalNote: booking.internalNote,
      subTotal: Number(mod.newSubTotal),
      discountTotal: Number(mod.newDiscountTotal),
      total: Number(mod.newTotal),
      status: "paid",
      modifiedFromId: booking.id,
      modificationCount: booking.modificationCount + 1,
    },
  });

  await tx.bookingSlot.createMany({
    data: session.slots.map((s, i) => ({
      bookingId: replacement.id,
      courtSlotId: BigInt(s.courtSlotId),
      courtId: mod.courtId,
      slotDate: mod.slotDate,
      hour: hourDates[i],
      rate: s.rate,
      amount: s.amount,
    })),
  });

  // What paid for the replacement: the old booking's money carried over (up
  // to the new total), then this change's Credit or KHQR part.
  const oldTotal = roundToCents(Number(mod.oldTotal));
  const newTotal = roundToCents(Number(mod.newTotal));
  const creditApplied = roundToCents(Number(mod.creditApplied));
  const bankDue = roundToCents(Number(mod.bankDue));
  const parts: [string, number][] = [
    [CARRIED_METHOD_CODE, roundToCents(Math.min(oldTotal, newTotal))],
    [WALKIN_CREDIT_METHOD_CODE, options.debitCredit ? creditApplied : 0],
    ["khqr", bankDue],
  ];
  for (const [code, amount] of parts) {
    if (amount <= 0) continue;
    const method = await tx.paymentMethod.findUniqueOrThrow({ where: { code } });
    await tx.bookingPaymentAllocation.create({
      data: {
        bookingId: replacement.id,
        paymentMethodId: method.id,
        couponId: null,
        amount,
        status: "confirmed",
        isActive: true,
      },
    });
  }

  if (options.debitCredit && creditApplied > 0) {
    await debitCustomerCreditTx(tx, mod.customerId, creditApplied, {
      action: MODIFICATION_DEBIT_ACTION,
      bookingId: replacement.id,
    });
  }
  const difference = roundToCents(Number(mod.difference));
  if (difference < 0) {
    await refundCustomerCreditTx(tx, mod.customerId, -difference, {
      action: MODIFICATION_REFUND_ACTION,
      bookingId: replacement.id,
    });
  }
  // The difference paid through ABA belongs to the replacement's receipt;
  // the old booking's own payment stays where it is, still paid.
  if (mod.paymentId) {
    await tx.payment.update({ where: { id: mod.paymentId }, data: { bookingId: replacement.id } });
  }

  // One active redemption per chain, so coupon usage counts don't grow; the
  // replacement's records what the coupon takes off the new price.
  if (booking.couponId) {
    const redemption = await tx.couponRedemption.findFirst({
      where: { bookingId: booking.id, isActive: true },
    });
    if (redemption) {
      await tx.couponRedemption.update({ where: { id: redemption.id }, data: { isActive: false } });
      await tx.couponRedemption.create({
        data: {
          couponId: redemption.couponId,
          bookingId: replacement.id,
          customerId: redemption.customerId,
          discountAmount: Number(mod.newDiscountTotal),
          isActive: true,
        },
      });
    }
  }

  await tx.bookingModification.update({
    where: { id: mod.id },
    data: { status: "applied", appliedAt: options.now, newBookingId: replacement.id },
  });
  return { ok: true, newBookingId: replacement.id };
}
```

`requestModification` applied branch:

```ts
    const { modification, newBookingId } = await prisma.$transaction(async (tx) => {
      const mod = await tx.bookingModification.create({ data: record });
      const applied = await applyModificationTx(tx, mod, { debitCredit: true, now });
      if (!applied.ok) throw new BookingError(applied.reason, 409);
      return { modification: mod, newBookingId: applied.newBookingId };
    }, BOOKING_TRANSACTION_OPTIONS);
    return {
      status: "applied" as const,
      modificationId: modification.id,
      newBookingId,
      difference: p.difference,
      creditApplied: p.creditApplied,
      refunded: p.difference < 0 ? -p.difference : 0,
    };
```

- [ ] **Step 5: Run — expect PASS**

Run: `pnpm vitest run lib/core/booking-modifications.apply.test.ts lib/core/booking-modifications.test.ts lib/core/payments.modification.test.ts && pnpm tsc --noEmit`
Expected: PASS for `lib/` (Mini App type errors from Task 2 may remain until Task 8).

- [ ] **Step 6: No commit.**

---

### Task 4: Telegram notices read the replacement

**Files:**
- Modify: `lib/core/booking-notice.ts` (`notifyBookingModified` ~line 237)
- Modify: `lib/core/refund-notice.ts` (`notifyModificationRefund` ~line 57)
- Test: `lib/core/booking-notice.test.ts`, `lib/core/refund-notice.test.ts`

**Interfaces:**
- Consumes: `BookingModification.newBooking` / `newBookingId` (Task 1), written by Task 3.

- [ ] **Step 1: Update tests first.** In both test files, the mocked `prisma.bookingModification.findUnique` result renames `booking:` to `newBooking:`. In `refund-notice.test.ts` also rename `bookingId:` to `newBookingId: BigInt(202)` and assert the ledger lookup uses it (use the mock name the file already has for `creditHistoryLog.findFirst`):

```ts
    expect(creditHistoryLogDb.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { bookingId: BigInt(202), action: "Booking modification refund" } }),
    );
```

Add to each file one case: `newBooking: null` (with status `applied`) → the send mock is not called.

- [ ] **Step 2: Run — expect FAIL** — `pnpm vitest run lib/core/booking-notice.test.ts lib/core/refund-notice.test.ts`

- [ ] **Step 3: Implement.** `booking-notice.ts`: rename the `booking: { select: {...} }` key in the select to `newBooking` (inner fields unchanged), then:

```ts
    // The replacement booking the change produced (2026-10-16).
    const booking = mod?.newBooking;
    if (!mod || mod.status !== "applied" || !booking?.customer.telegramId) return;

    const result = await sendTelegramMessage(
      booking.customer.telegramId,
      formatBookingUpdated(booking, mod),
    );
    if (!result.ok) {
      console.error("[telegram] booking update not sent", {
        bookingNo: booking.no,
        error: result.error,
      });
    }
```

`refund-notice.ts`: select `newBookingId: true` and `newBooking: { select: { no: true, customer: { select: { name: true, username: true, telegramId: true } } } }` instead of `bookingId` / `booking`; guard `!mod.newBookingId || !mod.newBooking?.customer.telegramId`; ledger lookup `where: { bookingId: mod.newBookingId, action: MODIFICATION_REFUND_ACTION }`; message uses `mod.newBooking.no` / `mod.newBooking.customer`. Comment: "The refund is logged on the replacement booking, in the same transaction that marked the change applied."

- [ ] **Step 4: Run — expect PASS** — `pnpm vitest run lib/core/booking-notice.test.ts lib/core/refund-notice.test.ts && pnpm tsc --noEmit`

- [ ] **Step 5: No commit.**

---

### Task 5: Admin core — reopen guard, chain history, refund, report

**Files:**
- Modify: `lib/core/bookings.ts` (`updateBooking` ~1091, `listBookings` ~964, `getBooking` ~993, new `bookingChainIds`, `cancelRefundAmountTx` ~1737)
- Modify: `lib/core/reports.ts` (`getCustomerBookingReport` ~60)
- Test: `lib/core/bookings.test.ts`, `lib/core/reports.test.ts`

**Interfaces:**
- Produces: `bookingChainIds(id: bigint): Promise<bigint[]>` (oldest first). `getBooking(id)` result gains `replacedBy: { id: bigint; no: string } | null` and `modifications` spans the chain (same row shape). `listBookings` rows gain `modifiedTo: { id: bigint } | null`.

- [ ] **Step 1: Failing tests** — `lib/core/bookings.test.ts` (add `bookingChainIds` to the import from `./bookings`):

```ts
/* Review focus 5: a replaced booking can't be reopened from the drawer —
 * its replacement already holds the customer's session and money. */
describe("updateBooking — a replaced booking is refused", () => {
  beforeEach(resetMocks);

  it("refuses with 409 and touches nothing", async () => {
    bookingFindUniqueMock.mockImplementation(({ where }: { where: { id?: bigint; modifiedFromId?: bigint } }) =>
      Promise.resolve(
        where.modifiedFromId === BigInt(101)
          ? { id: BigInt(202) }
          : { id: BigInt(101), status: "cancelled", discountTotal: 0 },
      ),
    );

    await expect(
      updateBooking(BigInt(101), { ...INPUT, customerId: "7", internalNote: null, paymentMethod: "cash" as const }, BigInt(3)),
    ).rejects.toMatchObject({ status: 409, message: "This booking was replaced by a change." });
    expect(transactionMock).not.toHaveBeenCalled();
  });
});

describe("bookingChainIds", () => {
  beforeEach(resetMocks);

  it("walks back to the original and forward to the current booking", async () => {
    // 202 replaced 101 and was replaced by 303.
    bookingFindUniqueMock.mockImplementation(({ where }: { where: { id?: bigint; modifiedFromId?: bigint } }) => {
      if (where.id === BigInt(202)) return Promise.resolve({ modifiedFromId: BigInt(101) });
      if (where.id === BigInt(101)) return Promise.resolve({ modifiedFromId: null });
      if (where.modifiedFromId === BigInt(202)) return Promise.resolve({ id: BigInt(303) });
      return Promise.resolve(null);
    });

    await expect(bookingChainIds(BigInt(202))).resolves.toEqual([BigInt(101), BigInt(202), BigInt(303)]);
  });
});
```

Refund test — find the existing cancel-refund describe in `lib/core/bookings.test.ts` (search `refundCreditToCustomer`) and add, in its style:

```ts
  it("refunds the carried amount plus the extra paid on a replacement booking", async () => {
    // B: total $20 = $15 carried from A (paid by KHQR on A) + $5 Credit on B.
    txBooking.findUniqueOrThrow.mockResolvedValue({ /* copy the describe's booking fixture */ id: BigInt(202), total: 20, customerId: BigInt(7), customer: { uuid: "c-7", creditBalance: 0 }, court: {}, bookingSlots: [] });
    txCreditHistoryLog.findMany.mockResolvedValue([{ amount: -5 }]);
    txPayment.findFirst.mockResolvedValue(null);
    txPayment.findMany.mockResolvedValue([]);
    txBookingPaymentAllocation.findMany.mockResolvedValue([
      { amount: 15, paymentMethod: { code: "carried" } },
      { amount: 5, paymentMethod: { code: "credits" } },
    ]);

    const r = await cancelBooking(BigInt(202), BigInt(3), { refundCreditToCustomer: true });

    expect(r.refunded).toBe(20);
  });
```

(Adapt the fixture to the describe's existing booking mock — keep `source: "mini_app"` on whatever `txBooking.findUnique` returns for `counterPaidTx`.)

`lib/core/reports.test.ts`: extend the hoisted mock to `{ paymentDb: { findMany: vi.fn() }, customerDb: { findMany: vi.fn() } }`, add `customer: customerDb` to the mocked prisma, import `getCustomerBookingReport` alongside `getCustomerPaymentReport`, and append:

```ts
describe("getCustomerBookingReport — a changed booking counts once", () => {
  it("leaves replaced rows out of every count and the spend", async () => {
    customerDb.findMany.mockResolvedValue([
      {
        id: BigInt(7),
        name: "Dara",
        bookings: [
          { id: BigInt(101), status: "cancelled", total: 15, modifiedFromId: null },
          { id: BigInt(202), status: "paid", total: 20, modifiedFromId: BigInt(101) },
          { id: BigInt(300), status: "cancelled", total: 10, modifiedFromId: null },
        ],
      },
    ]);

    const [row] = await getCustomerBookingReport();

    expect(row).toMatchObject({ totalBookings: 2, confirmed: 1, cancelled: 1, totalSpent: 20 });
  });
});
```

- [ ] **Step 2: Run — expect FAIL** — `pnpm vitest run lib/core/bookings.test.ts lib/core/reports.test.ts`

- [ ] **Step 3: Implement.** In `updateBooking`, right after the not-found check:

```ts
  // Replaced by a customer change (2026-10-16): it is cancelled, but its
  // replacement holds the session and the money, so reopening it (saving a
  // cancelled booking does) would double-book.
  const replacement = await prisma.booking.findUnique({
    where: { modifiedFromId: id },
    select: { id: true },
  });
  if (replacement) {
    throw new BookingError("This booking was replaced by a change.", 409);
  }
```

Above `getBooking`:

```ts
/** Every booking in `id`'s change chain, oldest first (2026-10-16). A chain
 *  is at most 3 rows (the 2-change cap), so a few point reads is fine. */
export async function bookingChainIds(id: bigint): Promise<bigint[]> {
  const ids = [id];
  let back = await prisma.booking.findUnique({ where: { id }, select: { modifiedFromId: true } });
  while (back?.modifiedFromId) {
    ids.unshift(back.modifiedFromId);
    back = await prisma.booking.findUnique({
      where: { id: back.modifiedFromId },
      select: { modifiedFromId: true },
    });
  }
  let next = await prisma.booking.findUnique({ where: { modifiedFromId: id }, select: { id: true } });
  while (next) {
    ids.push(next.id);
    next = await prisma.booking.findUnique({ where: { modifiedFromId: next.id }, select: { id: true } });
  }
  return ids;
}
```

In `getBooking`: in the include, replace `modifications: { orderBy: { createdAt: "desc" } },` with `modifiedTo: { select: { id: true, no: true } },`. After `if (!booking) return null;`:

```ts
  // A change creates a new booking (2026-10-16), so the history is every
  // request made on any booking of the chain.
  const chainModifications = await prisma.bookingModification.findMany({
    where: { bookingId: { in: await bookingChainIds(id) } },
    orderBy: { createdAt: "desc" },
  });
```

Replace the later uses of `booking.modifications` with `chainModifications`, and add `replacedBy: booking.modifiedTo,` to the returned object.

In `listBookings` include add `modifiedTo: { select: { id: true } },`.

In `cancelRefundAmountTx`, after `changePayments`:

```ts
  // A replacement booking (modify = cancel + new booking, 2026-10-16) was
  // paid partly with the old booking's money, which stays on the OLD id; its
  // only proof here is the `carried` allocation. `credits`/`khqr` ones are
  // not counted — the ledger debit and the change Payment above prove them.
  const carriedAllocations = await tx.bookingPaymentAllocation.findMany({
    where: {
      bookingId: id,
      status: "confirmed",
      isActive: true,
      paymentMethod: { code: CARRIED_METHOD_CODE },
    },
  });
```

and add `+ carriedAllocations.reduce((sum, a) => sum + Number(a.amount), 0)` to `abaPaid`. (If the existing test mocks for `txBookingPaymentAllocation.findMany` return rows without a `where` filter, make the refund test's mock answer by `where.paymentMethod?.code`.)

`lib/core/reports.ts` `getCustomerBookingReport`:

```ts
  // A changed booking is one booking (2026-10-16): the row a change replaced
  // is cancelled, but it's neither a cancellation nor another booking.
  const live = map(customers, (c) => {
    const replaced = new Set(
      c.bookings.flatMap((b) => (b.modifiedFromId != null ? [b.modifiedFromId.toString()] : [])),
    );
    return { ...c, bookings: filter(c.bookings, (b) => !replaced.has(b.id.toString())) };
  });
  const withBookings = filter(live, (c) => c.bookings.length > 0);
```

- [ ] **Step 4: Run — expect PASS** — `pnpm vitest run lib/core/bookings.test.ts lib/core/reports.test.ts && pnpm tsc --noEmit`

- [ ] **Step 5: No commit.**

---

### Task 6: Admin screens — "Replaced by change", no Edit on replaced

**Files:**
- Modify: `app/admin/(dashboard)/bookings/booking-detail-dialog.tsx` (type ~line 43, Cancel Reason section ~269, Edit button ~313)
- Modify: `app/admin/(dashboard)/bookings/bookings-client.tsx` (`isEditable` ~398 and its callers; row type)

**Interfaces:**
- Consumes: `getBooking().replacedBy` and `listBookings()[].modifiedTo` (Task 5) — check how the admin API serialises bigint (search `app/api/admin/bookings` for the serializer) so the client types use `string` ids.

- [ ] **Step 1: Detail dialog.** Add to the detail type: `replacedBy: { id: string; no: string } | null;`. Inside the "Cancel Reason" section, after the note paragraph:

```tsx
                  {/* Cancelled by a customer change (2026-10-16): a new
                      booking with the same number holds the session now. */}
                  {booking.replacedBy ? (
                    <p className="mt-1 text-muted-foreground">Replaced by change</p>
                  ) : null}
```

Change the Edit condition to `onEdit && !booking.replacedBy && includes(EDITABLE_BOOKING_STATUSES, booking.status)`. (Cancel is already only on `paid`.)

- [ ] **Step 2: List.** Add `modifiedTo: { id: string } | null;` to the row type; change `isEditable(status)` to:

```ts
/** Mirrors the server rule in `updateBooking`: every status, except a
 *  booking a customer change replaced (2026-10-16). */
function isEditable(b: { status: string; modifiedTo: { id: string } | null }) {
  return !b.modifiedTo && includes(EDITABLE_BOOKING_STATUSES, b.status);
}
```

and update its callers to pass the row.

- [ ] **Step 3: Verify** — `pnpm tsc --noEmit && pnpm lint && pnpm vitest run "app/admin"` → PASS.

- [ ] **Step 4: No commit.**

---

### Task 7: Mini App API — list the current booking, map old ids, chain money

**Files:**
- Create: `lib/core/booking-chain.ts`, `lib/core/booking-chain.test.ts`
- Modify: `app/api/customer/bookings/route.ts` (GET), `app/api/customer/bookings/route.test.ts`
- Modify: `app/(mini-app)/_lib/types.ts` if it declares the GET response

**Interfaces:**
- Produces: `chainLinks(rows: { id: bigint; modifiedFromId: bigint | null }[]): { currentOf(id: string): string; isReplaced(id: string): boolean }`. GET `/api/customer/bookings` → `{ bookings: CustomerBooking[]; replaced: Record<string, string> }` (replaced id → current id).

- [ ] **Step 1: Failing test** — `lib/core/booking-chain.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { chainLinks } from "./booking-chain";

describe("chainLinks", () => {
  const rows = [
    { id: BigInt(303), modifiedFromId: BigInt(202) },
    { id: BigInt(202), modifiedFromId: BigInt(101) },
    { id: BigInt(101), modifiedFromId: null },
    { id: BigInt(400), modifiedFromId: null },
  ];

  it("resolves any booking of a chain to the current one", () => {
    const { currentOf } = chainLinks(rows);
    expect(currentOf("101")).toBe("303");
    expect(currentOf("202")).toBe("303");
    expect(currentOf("303")).toBe("303");
  });

  it("leaves an unchanged booking as itself", () => {
    expect(chainLinks(rows).currentOf("400")).toBe("400");
  });

  it("tells replaced bookings apart from current ones", () => {
    const { isReplaced } = chainLinks(rows);
    expect(isReplaced("101")).toBe(true);
    expect(isReplaced("303")).toBe(false);
    expect(isReplaced("400")).toBe(false);
  });
});
```

Run: `pnpm vitest run lib/core/booking-chain.test.ts` → FAIL.

- [ ] **Step 2: Implement** `lib/core/booking-chain.ts`:

```ts
/**
 * Customer changes create a new booking (2026-10-16): the old row is
 * cancelled and its replacement points back with `modifiedFromId`. Given a
 * customer's bookings, resolves any of them to the current booking of its
 * chain. Pure — callers pass rows they already loaded.
 */
export function chainLinks(rows: { id: bigint; modifiedFromId: bigint | null }[]) {
  const replacedBy = new Map<string, string>();
  for (const r of rows) {
    if (r.modifiedFromId != null) replacedBy.set(r.modifiedFromId.toString(), r.id.toString());
  }
  return {
    currentOf(id: string): string {
      let current = id;
      while (replacedBy.has(current)) current = replacedBy.get(current)!;
      return current;
    },
    isReplaced(id: string): boolean {
      return replacedBy.has(id);
    },
  };
}
```

Run → PASS.

- [ ] **Step 3: Failing route tests** — in `app/api/customer/bookings/route.test.ts`, find the GET fixture builder (search `listed(` or the object passed to the `listCustomerBookings` mock) and add `modifiedFromId: null` to it. Then add (using that builder and mock names):

```ts
  // Review focus 4 + ticket money over the chain (2026-10-16).
  describe("a changed booking", () => {
    // A: $15 paid by KHQR, replaced. B: $20 = $15 carried + $5 Credit.
    const old = () =>
      listed({
        id: BigInt(101),
        status: "cancelled",
        modificationCount: 0,
        total: 15,
        paymentMethod: { code: "khqr" },
        paymentAllocations: [],
        creditHistoryLogs: [],
      });
    const current = () =>
      listed({
        id: BigInt(202),
        modifiedFromId: BigInt(101),
        modificationCount: 1,
        total: 20,
        paymentAllocations: [
          { paymentMethod: { code: "carried" } },
          { paymentMethod: { code: "credits" } },
        ],
        creditHistoryLogs: [{ amount: -5, action: "Booking modification" }],
      });
    const realCancel = () => listed({ id: BigInt(300), status: "cancelled", modifiedFromId: null });

    it("lists the current booking, keeps real cancellations, and maps the old id", async () => {
      listMock.mockResolvedValue([current(), realCancel(), old()]);

      const body = await (await GET()).json();

      expect(body.bookings.map((b: { id: string }) => b.id)).toEqual(["202", "300"]);
      expect(body.replaced).toEqual({ "101": "202" });
    });

    it("combines how the chain was paid, without 'carried'", async () => {
      listMock.mockResolvedValue([current(), old()]);

      const [b] = (await (await GET()).json()).bookings;

      expect(b.paidWith).toEqual(["khqr", "credits"]);
      expect(b.creditApplied).toBe(5);
      expect(b.no).toBe(old().no);
    });
  });
```

Run: `pnpm vitest run app/api/customer/bookings/route.test.ts` → FAIL.

- [ ] **Step 4: Implement the route.** Imports: `filter`, `flatMap`, `groupBy`, `map`, `uniq` from `lodash-es`; `CARRIED_METHOD_CODE` from `@/lib/core/bookings`; `chainLinks` from `@/lib/core/booking-chain`. In `paidWithCodes` replace the return:

```ts
  // "carried" is bookkeeping for money moved from the replaced booking, not
  // a method the customer paid with.
  return uniq(codes.filter((c) => c !== CARRIED_METHOD_CODE));
```

In `GET`, after `listCustomerBookings`:

```ts
  // A change replaces the booking (2026-10-16): only the current booking of
  // each chain is listed; a replaced id maps to it so links to it still open.
  const { currentOf, isReplaced } = chainLinks(bookings);
  const chains = groupBy(bookings, (b) => currentOf(b.id.toString()));
  const replaced = Object.fromEntries(
    map(filter(bookings, (b) => isReplaced(b.id.toString())), (b) => [
      b.id.toString(),
      currentOf(b.id.toString()),
    ]),
  );
```

Map over `filter(bookings, (b) => !isReplaced(b.id.toString()))` instead of `bookings`; inside:

```ts
      // The chain's money, oldest first — the ticket reads as one booking.
      const chain = [...(chains[booking.id.toString()] ?? [booking])].reverse();
```

then `paidWith: uniq(flatMap(chain, paidWithCodes)),` and `creditApplied: creditSpent({ total: booking.total, creditHistoryLogs: flatMap(chain, (c) => c.creditHistoryLogs) }),`. Return `NextResponse.json({ bookings: …, replaced })`.

If `app/(mini-app)/_lib/types.ts` declares this response, extend it with `replaced?: Record<string, string>` (optional so other consumers compile unchanged).

Run: `pnpm vitest run app/api/customer/bookings/route.test.ts lib/core/booking-chain.test.ts` → PASS.

- [ ] **Step 5: No commit.**

---

### Task 8: Mini App screens — Payment Method on modify, old-id resolution

**Files:**
- Create: `app/(mini-app)/_components/payment-method-card.tsx`
- Modify: `app/(mini-app)/book/book-client.tsx` (~1571–1660: use the shared card)
- Modify: `app/(mini-app)/_lib/modify-booking.ts` (+ `modify-booking.test.ts`)
- Modify: `app/(mini-app)/bookings/[id]/modify/modify-client.tsx`
- Modify: `app/(mini-app)/bookings/[id]/booking-detail-client.tsx`

**Interfaces:**
- Consumes: quote shape from Task 2 (`difference`, `creditBalance`, no split); `replaced` map from Task 7; `PayWith` from `@/lib/core/payment-split`.
- Produces: `PaymentMethodCard({ payWith, onPick, creditBalance, showShort, shortRef })`; `modifySplit(difference: number, payWith: PayWith | null): ModifyQuote`; `modifyPriceRows(quote: ModifyQuote)` (no balance arg).

Read `node_modules/next/dist/docs/` for `useRouter().replace` before Step 6.

- [ ] **Step 1: Failing helper tests** — in `app/(mini-app)/_lib/modify-booking.test.ts` add (import `modifySplit`):

```ts
describe("modifySplit — the customer's pick pays the whole extra", () => {
  it("puts it all on Credit", () => {
    expect(modifySplit(5, "credits")).toEqual({ difference: 5, creditApplied: 5, bankDue: 0 });
  });
  it("puts it all on KHQR", () => {
    expect(modifySplit(5, "khqr")).toEqual({ difference: 5, creditApplied: 0, bankDue: 5 });
  });
  it("has nothing to split when cheaper or the same", () => {
    expect(modifySplit(-3, "khqr")).toEqual({ difference: -3, creditApplied: 0, bankDue: 0 });
    expect(modifySplit(0, null)).toEqual({ difference: 0, creditApplied: 0, bankDue: 0 });
  });
});

describe("modifyPriceRows — one bold line for the extra", () => {
  it("shows the extra as Total, whichever way it is paid", () => {
    expect(modifyPriceRows({ difference: 5, creditApplied: 5, bankDue: 0 })).toEqual({
      rows: [],
      total: { label: "Total", value: "$5.00" },
    });
  });
});
```

Delete existing `modifyPriceRows` tests that expect the struck "Credits" row or the "credits left" hint. Keep the `modifySummaryLine` / `confirmChangeQuestion` tests — they still hold for a split built by `modifySplit` (no case has both parts > 0 anymore, but the functions may keep handling it).

Run: `pnpm vitest run "app/(mini-app)/_lib/modify-booking.test.ts"` → FAIL.

- [ ] **Step 2: Implement helpers** in `modify-booking.ts`:

```ts
import type { PayWith } from "@/lib/core/payment-split";

/** The change's split from the customer's pick (2026-10-16): Credit or KHQR
 *  pays the whole extra, as on a new booking. Nothing to split otherwise. */
export function modifySplit(difference: number, payWith: PayWith | null): ModifyQuote {
  const due = difference > 0 ? difference : 0;
  return {
    difference,
    creditApplied: payWith === "credits" ? due : 0,
    bankDue: payWith === "khqr" ? due : 0,
  };
}
```

Replace `modifyPriceRows` with:

```ts
/** The summary card's price line below "New total": the extra as one bold
 *  "Total" (2026-10-16 — how it's paid is the Payment Method card's job). A
 *  cheaper change has no bold line — "New total" says it all (2026-10-01). */
export function modifyPriceRows(quote: ModifyQuote): { rows: PriceRow[]; total: PriceRow | null } {
  if (quote.difference < 0) return { rows: [], total: null };
  if (quote.difference === 0) return { rows: [], total: { label: "No price change", value: "" } };
  return { rows: [], total: { label: "Total", value: formatCurrency(quote.difference) } };
}
```

Run the helper tests → PASS.

- [ ] **Step 3: Shared card** — create `app/(mini-app)/_components/payment-method-card.tsx` by **moving** the JSX of book-client's Payment Method `<section>` (book-client.tsx ~1571–1660, including its comment) into:

```tsx
"use client";

import type { RefObject } from "react";
import { Landmark, Wallet } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import type { PayWith } from "@/lib/core/payment-split";

/** Payment Method (2026-10-05, after the client's reference): one white card,
 *  a full-width row per method, nothing preselected. Never disabled: a short
 *  balance can still be picked, and the caller shows "Not enough credits
 *  balance" under Credit on Pay (`showShort`). Shared by the booking payment
 *  step and the modify summary (2026-10-16). */
export function PaymentMethodCard({
  payWith,
  onPick,
  creditBalance,
  showShort,
  shortRef,
}: {
  payWith: PayWith | null;
  onPick: (method: PayWith) => void;
  creditBalance: number;
  showShort: boolean;
  shortRef?: RefObject<HTMLParagraphElement | null>;
}) {
  // ← the moved <section className="mt-5 px-5"> … </section>, with:
  //   isActive = payWith === id
  //   showShort row flag = id === "credits" && isActive && showShort
  //   onClick={() => onPick(id)}
  //   ref={shortRef} on the "Not enough credits balance" <p>
  // and RadioDot copied in as a local function (it stays in book-client too
  // if book-client uses it elsewhere — check with grep before deleting).
}
```

In book-client replace the section with:

```tsx
          <PaymentMethodCard
            payWith={payWith}
            onPick={pickPayWith}
            creditBalance={creditBalance}
            showShort={creditShortShown && !creditCovers}
            shortRef={creditShortRef}
          />
```

Check the book flow renders identically (Step 7).

- [ ] **Step 4: Modify summary uses the pick.** In `modify-client.tsx`:

1. `Quote` type: `type Quote = { oldTotal: number; newSubTotal: number; newDiscountTotal: number; newTotal: number; difference: number; creditBalance: number };`
2. State next to `confirmOpen`:

```tsx
  // How the customer pays a pricier change (2026-10-16), as on a new
  // booking: nothing preselected; Credit on a short balance stays picked and
  // Confirm shows "Not enough credits balance" under it.
  const [payWith, setPayWith] = useState<PayWith | null>(null);
  const [creditShortShown, setCreditShortShown] = useState(false);
  const creditShortRef = useRef<HTMLParagraphElement>(null);
```

3. Derived, replacing `priceRows`:

```tsx
  const split = quote ? modifySplit(quote.difference, payWith) : null;
  const priceRows = split ? modifyPriceRows(split) : null;
  const needsPick = !!quote && quote.difference > 0;
  const creditCovers = !!quote && quote.creditBalance >= quote.difference;
```

Remove the now-unused `me` SWR call if nothing else uses it.
4. `confirmChange`: send `...(needsPick && payWith ? { payWith } : {})` in the POST body; build `details`/outcome payments from `split` (pending: `split ?? modifySplit(res.bankDue, "khqr")`; applied: `modifySplit(res.difference, payWith)`).
5. Below the summary `<section>` and above `{error ? …}`:

```tsx
          {needsPick && quote ? (
            <PaymentMethodCard
              payWith={payWith}
              onPick={(m) => {
                haptic();
                setPayWith(m);
                setCreditShortShown(false);
              }}
              creditBalance={quote.creditBalance}
              showShort={creditShortShown && !creditCovers}
              shortRef={creditShortRef}
            />
          ) : null}
```

6. Confirm button: `disabled={!quote || submitting || !!resumablePayment || (needsPick && !payWith)}`; `onClick`:

```tsx
              onClick={() => {
                haptic();
                // Same rule as a new booking: Credit only if it covers it all.
                if (needsPick && payWith === "credits" && !creditCovers) {
                  setCreditShortShown(true);
                  creditShortRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                  return;
                }
                setConfirmOpen(true);
              }}
```

7. `ConfirmSheet`: `question={confirmChangeQuestion(split!)}` and `confirmLabel={confirmChangeLabel(split)}` (guarded by `confirmOpen && quote && split`).
8. Old id after the change (Review focus 4): change the booking lookup to

```tsx
  const { data } = useSWR<{ bookings: CustomerBooking[]; replaced?: Record<string, string> }>(
    "/api/customer/bookings",
    customerFetcher,
  );
  // Once a change is applied this id is the replaced booking; the list maps
  // it to the new one (2026-10-16), so a revalidate never shows "can't be found".
  const booking = data?.bookings.find((b) => b.id === (data.replaced?.[id] ?? id)) ?? null;
```

(The outcome screen already renders before the `!booking` check — keep that order.)

- [ ] **Step 5: Detail redirect** — `booking-detail-client.tsx`:

```tsx
  const { data } = useSWR<{ bookings: CustomerBooking[]; replaced?: Record<string, string> }>(
    "/api/customer/bookings",
    customerFetcher,
  );
  // A replaced booking id (a Telegram link, an old bookmark) opens the
  // booking that replaced it (2026-10-16).
  const replacedBy = data?.replaced?.[id];
  useEffect(() => {
    if (replacedBy) router.replace(`/bookings/${replacedBy}`);
  }, [replacedBy, router]);

  if (!data || replacedBy) return <LoadingSpinner />;
```

(import `useEffect` from `react`; keep the rest.)

- [ ] **Step 6: Verify** — `pnpm test && pnpm tsc --noEmit && pnpm lint` → all PASS.

- [ ] **Step 7: Visual check (headless or dev browser).** `pnpm dev`; open the Mini App in a browser with a dev customer session (see `reference_ngrok_device_debug` memory / existing dev login). Check: new booking payment step looks unchanged; modify to a pricier slot shows the Payment Method card, Confirm disabled until a pick, Credit on short balance shows the inline red line; modify to a cheaper slot shows no card. Screenshot both for the user.

- [ ] **Step 8: No commit.**

---

### Task 9: Real-flow verification (dev DB)

Per project practice, unit tests alone don't count as "works". Report anything verified only by unit tests.

- [ ] **Step 1:** `pnpm dev`; in the Mini App make a booking with a fixed promo (e.g. $20 − $5 = $15) paid by KHQR sandbox (or Credit if sandbox is blocked — say which).
- [ ] **Step 2: Pricier change with Credit** ($25 − $5 = $20, pay $5 by Credit). In the DB (`pnpm prisma studio` or psql on `DIRECT_URL`):

```sql
SELECT id, no, status, cancel_reason, modification_count, modified_from_id, total FROM bookings WHERE no = '<no>' ORDER BY id;
SELECT b.id, pm.code, a.amount FROM booking_payment_allocations a JOIN payment_methods pm ON pm.id = a.payment_method_id JOIN bookings b ON b.id = a.booking_id WHERE b.no = '<no>' AND a.is_active;
SELECT booking_id, purpose, status, amount FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE no = '<no>') ORDER BY id;
SELECT booking_id, amount, action FROM credit_history_logs WHERE booking_id IN (SELECT id FROM bookings WHERE no = '<no>') ORDER BY id;
```

Expected: A `cancelled` / "Modified by customer", total $15, its KHQR payment still `confirmed`; B `paid`, same no, count 1, `modified_from_id` = A, total $20; B allocations carried $15 + credits $5; −$5 ledger row on B. My Bookings shows one card with the same number; Telegram BOOKING UPDATED arrives.
- [ ] **Step 3: Pricier change with KHQR on B**, leaving the Mini App on the ABA sheet and coming back, then paying. Expected: C count 2, allocations carried + khqr; the change payment's `booking_id` = C; the modify screen shows the outcome, not "can't be found".
- [ ] **Step 4:** Third change refused ("already been changed twice"). `/bookings/<A id>` redirects to C. Admin: A and B show Cancelled with "Replaced by change", no Edit; history dialog on any row shows both changes; Customer Bookings report counts 1 booking, 0 cancelled.
- [ ] **Step 5: Cheaper change** on a fresh booking → refund to credit on the new row; CREDIT REFUNDED notice.
- [ ] **Step 6:** Admin cancels C with Refund to credit → refund = C's total (carried + extra).
- [ ] **Step 7:** A brand-new booking gets the next unused number (not a repeat).
- [ ] **Step 8:** Report to the user: what was tapped through, what was checked in the DB, what only passed unit tests. No commit.
