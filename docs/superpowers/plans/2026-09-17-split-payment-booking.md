# Split Payment at Booking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the either/or payment-method choice at booking with an automatic waterfall — promo discount, then credits, then the bank for whatever is still owed.

**Architecture:** One pure function computes the split server-side and is the only source of those numbers. A booking that splits holds its court and records the intended credit spend as `BookingPaymentAllocation` rows in `pending`; the credit debit happens only when the ABA half settles, in the same transaction that confirms the booking. A checkout that never completes therefore leaves the balance untouched.

**Tech Stack:** Next.js (App Router, route handlers), Prisma + PostgreSQL, vitest (node environment, no jsdom), Tailwind, pnpm.

**Spec:** `docs/superpowers/specs/2026-09-17-split-payment-booking-design.md`

## Global Constraints

- **Money is never computed on the client.** The client displays server numbers; it never sends an amount. Existing rule, stated at `app/api/customer/bookings/route.ts:20-22`.
- **All amounts are whole cents** from `Decimal(8,2)` columns. Use `roundToCents` from `lib/core/bookings.ts` for any arithmetic result that is written or compared. It is private today; Task 1 exports it.
- **`Payment.amount` for a split booking is `bankDue`, never `total`.** `refundAmountForCancellation` sums the credit debit and the confirmed payment; setting it to `total` would refund more than was taken.
- **Allocations are written for the split case only** — `creditApplied > 0` **and** `bankDue > 0`. Credits-only bookings are evidenced by their `CreditHistoryLog` debit; pure-ABA by their `Payment` row.
- **`debitCustomerCreditTx` throws** `Error("Insufficient credit balance.")` when the balance guard matches nothing (`lib/core/customers.ts:140`). It does not return a count. Settlement must catch it.
- **Tests run with `pnpm test`** (vitest, node environment). There is no jsdom — React components are not unit-tested in this repo. Extract pure decisions and test those, following `isDefinitivePollFailure` in `app/(mini-app)/_components/topup-sheet.tsx`.
- **Every task ends green:** `pnpm test && pnpm exec tsc --noEmit && pnpm lint` before the commit.

---

### Task 1: The waterfall function

**Files:**
- Create: `lib/core/payment-split.ts`
- Test: `lib/core/payment-split.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `splitPayment(total: number, creditBalance: number): { creditApplied: number; bankDue: number }` — used by Tasks 2, 4 and 6.

- [ ] **Step 1: Write the failing test**

Create `lib/core/payment-split.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { splitPayment } from "./payment-split";

describe("splitPayment", () => {
  it("puts the whole total on the bank when there is no credit", () => {
    expect(splitPayment(24, 0)).toEqual({ creditApplied: 0, bankDue: 24 });
  });

  it("puts the whole total on credit when the balance covers it", () => {
    expect(splitPayment(24, 40)).toEqual({ creditApplied: 24, bankDue: 0 });
  });

  it("spends the exact balance and bills the rest when credit falls short", () => {
    expect(splitPayment(24, 15)).toEqual({ creditApplied: 15, bankDue: 9 });
  });

  /* The boundary that decides whether a checkout is opened at all. */
  it("opens no bank charge when the balance exactly equals the total", () => {
    expect(splitPayment(24, 24)).toEqual({ creditApplied: 24, bankDue: 0 });
  });

  /* A coupon can take the total to zero; PayWay rejects an amount of 0.00,
   * so this must never produce a bank charge. */
  it("charges nothing at all for a zero total", () => {
    expect(splitPayment(0, 15)).toEqual({ creditApplied: 0, bankDue: 0 });
  });

  /* Defensive: a negative balance is a data problem, not a licence to bill a
   * negative amount or to credit the customer for booking. */
  it("treats a negative balance as no credit", () => {
    expect(splitPayment(24, -5)).toEqual({ creditApplied: 0, bankDue: 24 });
  });

  /* Both halves must be whole cents, and must still sum to the total. Naive
   * subtraction on floats gives 0.7000000000000002 here. */
  it("keeps both halves at whole cents that sum back to the total", () => {
    const { creditApplied, bankDue } = splitPayment(12.3, 11.6);

    expect(creditApplied).toBe(11.6);
    expect(bankDue).toBe(0.7);
    expect(creditApplied + bankDue).toBeCloseTo(12.3, 10);
  });
});
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `pnpm vitest run lib/core/payment-split.test.ts`
Expected: FAIL — `Failed to resolve import "./payment-split"`.

- [ ] **Step 3: Write the implementation**

Create `lib/core/payment-split.ts`:

```ts
import { roundToCents } from "./bookings";

/**
 * How a booking's total is divided between the customer's credit balance and
 * the bank.
 *
 * The whole payment model in one function, deliberately: the quote endpoint,
 * booking creation and the API response all read their numbers from here, so
 * the three can never disagree about what a customer owes. Pure, so every
 * edge below is pinned by a test rather than discovered in production.
 *
 * Credits always apply in full, up to the amount owed — the customer makes no
 * choice (see the spec's Alternatives). `bankDue` of 0 is the signal that no
 * checkout should be opened at all, which also keeps a $0 total (a coupon
 * covering the booking) away from PayWay, which rejects an `amount` of
 * "0.00".
 */
export function splitPayment(
  total: number,
  creditBalance: number,
): { creditApplied: number; bankDue: number } {
  const owed = Math.max(0, total);
  const available = Math.max(0, creditBalance);

  const creditApplied = roundToCents(Math.min(available, owed));
  // Subtracted from the rounded figure, not the raw one, so the two halves
  // always sum back to the total in whole cents.
  const bankDue = roundToCents(owed - creditApplied);

  return { creditApplied, bankDue };
}
```

- [ ] **Step 4: Export `roundToCents`**

It is declared private today — `lib/core/bookings.ts:40` reads `function roundToCents(`. Add `export`:

```ts
export function roundToCents(amount: number): number {
```

Nothing else changes; its three existing call sites in that file are unaffected.

- [ ] **Step 5: Run the test and watch it pass**

Run: `pnpm vitest run lib/core/payment-split.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 6: Verify the whole suite is still green**

Run: `pnpm test && pnpm exec tsc --noEmit && pnpm lint`
Expected: all pass, exit 0.

- [ ] **Step 7: Commit**

```bash
git add lib/core/payment-split.ts lib/core/payment-split.test.ts lib/core/bookings.ts
git commit -m "Add splitPayment — the credits/bank waterfall"
```

---

### Task 2: The quote exposes the split

The payment step needs to show `Credits applied` and `Pay with ABA` *before* the customer confirms, and the promo APPLY button must update all three lines in one round trip.

**Files:**
- Modify: `lib/core/bookings.ts` — `quoteCustomerBooking` (line 409)
- Test: `lib/core/bookings.test.ts`

**Interfaces:**
- Consumes: `splitPayment` from Task 1.
- Produces: `quoteCustomerBooking` resolves to `{ subTotal, discount, total, coupon, creditApplied, bankDue }`. Task 7 renders these.

- [ ] **Step 1: Write the failing test**

Add to `lib/core/bookings.test.ts`, inside the existing `quoteCustomerBooking` describe block if there is one, otherwise as a new block. Follow the mocking already used in that file for `prisma`:

```ts
describe("quoteCustomerBooking — the credits waterfall", () => {
  it("reports how much credit applies and what the bank is left to take", async () => {
    // A $24 court fee against a $15 balance: the customer sees both halves
    // before they commit to anything.
    const quote = await quoteCustomerBooking(
      { courtId: "1", date: "2026-09-20", hours: ["18:00"], pricingMode: "full_court", peopleCount: 1 },
      BigInt(7),
    );

    expect(quote.total).toBe(24);
    expect(quote.creditApplied).toBe(15);
    expect(quote.bankDue).toBe(9);
  });
});
```

Set the court price and the customer's `creditBalance` of 15 through the same mocks the neighbouring tests in this file use. Read the top of `lib/core/bookings.test.ts` first and copy its setup exactly — do not invent a new mocking style.

- [ ] **Step 2: Run the test and watch it fail**

Run: `pnpm vitest run lib/core/bookings.test.ts`
Expected: FAIL — `expected undefined to be 15`, because the quote has no such field yet.

- [ ] **Step 3: Implement**

In `lib/core/bookings.ts`, import the function at the top:

```ts
import { splitPayment } from "./payment-split";
```

`quoteCustomerBooking` currently returns early for the no-coupon case and again after applying a coupon. Both returns must carry the split. Read the customer's balance once, before those returns:

```ts
  const customer = await prisma.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { creditBalance: true },
  });
  const balance = Number(customer.creditBalance);
```

Then change the no-coupon return from:

```ts
  if (!input.redeemCode) {
    return { subTotal, discount: 0, total: subTotal, coupon: null };
  }
```

to:

```ts
  if (!input.redeemCode) {
    return {
      subTotal,
      discount: 0,
      total: subTotal,
      coupon: null,
      ...splitPayment(subTotal, balance),
    };
  }
```

and spread `...splitPayment(total, balance)` into the coupon return at the end of the function in the same way, using that branch's own `total`.

This is a preview, not a reservation — the balance is read again inside the booking transaction, and that read is the one that decides (Task 4).

- [ ] **Step 4: Run the test and watch it pass**

Run: `pnpm vitest run lib/core/bookings.test.ts`
Expected: PASS.

- [ ] **Step 5: Verify the whole suite**

Run: `pnpm test && pnpm exec tsc --noEmit && pnpm lint`
Expected: all pass. `/api/customer/coupons/apply` returns the quote verbatim, so it gains the two fields with no change of its own.

- [ ] **Step 6: Commit**

```bash
git add lib/core/bookings.ts lib/core/bookings.test.ts
git commit -m "Report creditApplied and bankDue from the booking quote"
```

---

### Task 3: The checkout charges an explicit amount

`createBookingPayment` hardcodes `const amount = Number(booking.total)` at line 258. A split booking must charge `bankDue`.

**Files:**
- Modify: `lib/core/payments.ts` — `BookingPaymentInput` and `createBookingPayment` (line 245)
- Test: `lib/core/payments.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `createBookingPayment(booking, { paymentOption, amount }, customerId)` — `amount` is the sum to charge. Task 6 passes `bankDue`.

- [ ] **Step 1: Write the failing test**

Add to the existing `describe("createBookingPayment — writes before calling PayWay")` block in `lib/core/payments.test.ts`:

```ts
  /* A split booking pays part by credit, so the checkout must be opened for
   * the remainder alone. Charging the full total here would take the credit
   * portion twice — and, because refundAmountForCancellation sums the credit
   * debit and the confirmed payment, would refund more than was ever taken. */
  it("charges the amount it is given, not the booking total", async () => {
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({
      statusCode: "0",
      message: "ok",
      checkoutQrUrl: "https://checkout-sandbox.payway.com.kh/c/x",
    });

    // total 35, but only 9 is owed to the bank.
    await createBookingPayment(
      bookingForPayment(),
      { paymentOption: "abapay_khqr", amount: 9 },
      BigInt(7),
    );

    expect(paymentDb.create.mock.calls[0][0].data.amount).toBe(9);
    expect(paywayMocks.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 9 }),
    );
  });
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `pnpm vitest run lib/core/payments.test.ts`
Expected: FAIL — `expected 35 to be 9`.

- [ ] **Step 3: Implement**

In `lib/core/payments.ts`, add `amount` to `BookingPaymentInput`:

```ts
export type BookingPaymentInput = {
  paymentOption: "abapay_khqr" | "abapay_khqr_deeplink";
  /** What to charge the bank — `bankDue`, not the booking total. A split
   *  booking pays the rest from credit, and charging the total here would
   *  take that part twice. */
  amount: number;
};
```

Replace line 258:

```ts
  const amount = Number(booking.total);
```

with:

```ts
  const amount = input.amount;
```

Leave `courtTotal` and `discountTotal` on the `Payment` row as they are — they describe the booking, not what this checkout takes.

- [ ] **Step 4: Run the test and watch it pass**

Run: `pnpm vitest run lib/core/payments.test.ts`
Expected: PASS. Other tests in this block will fail to typecheck until they pass `amount`; add `amount: 35` (the booking total from `bookingForPayment()`) to each existing `createBookingPayment` call in the test file so they keep asserting today's behaviour.

- [ ] **Step 5: Verify the whole suite**

Run: `pnpm test && pnpm exec tsc --noEmit && pnpm lint`
Expected: all pass. `tsc` will point at `app/api/customer/bookings/route.ts` if that call site was missed — pass `amount: Number(booking.total)` there for now; Task 6 replaces it with `bankDue`.

- [ ] **Step 6: Commit**

```bash
git add lib/core/payments.ts lib/core/payments.test.ts app/api/customer/bookings/route.ts
git commit -m "Charge createBookingPayment an explicit amount"
```

---

### Task 4: Booking creation computes the split and records intent

**Files:**
- Modify: `lib/core/bookings.ts` — `createWalkInBooking` (line 214) and `createCustomerBooking` (line 382)
- Test: `lib/core/bookings.test.ts`

**Interfaces:**
- Consumes: `splitPayment` from Task 1.
- Produces: `createCustomerBooking(input, customerId, { paymentMethod })` returns the booking with two extra fields, `creditApplied` and `bankDue`, decided server-side. Task 6 reads them.

- [ ] **Step 1: Write the failing tests**

Add to `lib/core/bookings.test.ts`, matching the file's existing mock setup:

```ts
describe("createCustomerBooking — the credits waterfall", () => {
  /* The balance is read inside the transaction, so this is the number that
   * decides — not the one the customer was shown on the payment step. */
  it("spends the balance and leaves the remainder to the bank", async () => {
    // customer balance 15, booking total 24
    const booking = await createCustomerBooking(selection(), BigInt(7), {
      paymentMethod: "aba",
    });

    expect(booking.creditApplied).toBe(15);
    expect(booking.bankDue).toBe(9);
  });

  /* The load-bearing rule. The customer leaves for the ABA app and may never
   * come back; debiting here would strand their credit against a booking that
   * expires. settlePayment debits instead (Task 5). */
  it("does NOT debit the balance when a bank remainder is still owed", async () => {
    await createCustomerBooking(selection(), BigInt(7), { paymentMethod: "aba" });

    expect(txCustomer.updateMany).not.toHaveBeenCalled();
    expect(txCreditHistoryLog.create).not.toHaveBeenCalled();
  });

  it("writes one allocation per method for a split booking", async () => {
    await createCustomerBooking(selection(), BigInt(7), { paymentMethod: "aba" });

    const written = txBookingPaymentAllocation.create.mock.calls.map((c) => c[0].data);
    expect(written).toHaveLength(2);
    expect(written.map((w) => Number(w.amount)).sort()).toEqual([9, 15]);
    expect(written.every((w) => w.status === "pending")).toBe(true);
  });

  /* Allocations exist to record credit that has been promised but not yet
   * spent. A booking paid entirely by credit has no such state — its
   * CreditHistoryLog debit is the record — so it writes none. */
  it("writes no allocations when credit covers the whole booking", async () => {
    // balance 40, total 24
    await createCustomerBooking(selection(), BigInt(7), { paymentMethod: "aba" });

    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("writes no allocations when no credit is used at all", async () => {
    // balance 0, total 24
    await createCustomerBooking(selection(), BigInt(7), { paymentMethod: "aba" });

    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });
});
```

Add `bookingPaymentAllocation: { create: vi.fn() }` and `customer: { findUniqueOrThrow, updateMany }` to the transaction client mock in this file's `vi.hoisted` block, following how `txBooking` and `txBookingSlot` are already declared. Write a `selection()` helper returning the standard input if the file does not already have one.

- [ ] **Step 2: Run the tests and watch them fail**

Run: `pnpm vitest run lib/core/bookings.test.ts`
Expected: FAIL — `expected undefined to be 15` on the first, and the allocation mock never called on the others.

- [ ] **Step 3: Implement**

In `createWalkInBooking`, after `total` is computed (around line 270) and inside the transaction where `customer` is already loaded:

```ts
        // Read inside the transaction, from the row this booking is about to
        // be judged against — never from the preview the customer was shown
        // on the payment step, which can be minutes stale.
        const { creditApplied, bankDue } = options?.holdForPayment
          ? splitPayment(total, Number(customer.creditBalance))
          : { creditApplied: total, bankDue: 0 };
```

Change the hold decision so a booking only holds when money is actually owed to the bank:

```ts
        const holdForPayment = Boolean(options?.holdForPayment) && bankDue > 0;
        const debitCreditFromCustomer =
          Boolean(options?.debitCreditFromCustomer) ||
          (Boolean(options?.holdForPayment) && bankDue === 0);
```

This subsumes the existing `total > 0` special case: a $0 total gives `bankDue === 0`, so it still takes the credits path and debits $0, exactly as the comment at line 277 describes.

After the booking is created and the coupon redemption written, record the intent — split case only:

```ts
        // Only a split booking has credit that is promised but not yet spent.
        // A credits-only booking is evidenced by its CreditHistoryLog debit
        // and a pure-ABA booking by its Payment row; neither gains anything
        // from a second record, so neither writes one.
        if (creditApplied > 0 && bankDue > 0) {
          const [credits, khqr] = await Promise.all([
            tx.paymentMethod.findUniqueOrThrow({ where: { code: "credits" } }),
            tx.paymentMethod.findUniqueOrThrow({ where: { code: "khqr" } }),
          ]);
          await tx.bookingPaymentAllocation.create({
            data: {
              bookingId: booking.id,
              paymentMethodId: credits.id,
              couponId,
              amount: creditApplied,
              status: "pending",
              isActive: true,
            },
          });
          await tx.bookingPaymentAllocation.create({
            data: {
              bookingId: booking.id,
              paymentMethodId: khqr.id,
              couponId: null,
              amount: bankDue,
              status: "pending",
              isActive: true,
            },
          });
        }
```

Return `creditApplied` and `bankDue` alongside the booking from `createWalkInBooking`, and pass them straight through `createCustomerBooking`.

**There is no `credits` payment method yet — it must be added in this task.** `prisma/seed.ts:154-158` seeds only `cash`, `card`, `khqr` and `bank`, and the database confirms it. Add the row to that list:

```ts
  const PAYMENT_METHODS = [
    { name: "Cash", code: "cash", channel: "staff" },
    { name: "Card", code: "card", channel: "staff" },
    { name: "KHQR", code: "khqr", channel: "system" },
    { name: "Bank Transfer", code: "bank", channel: "system" },
    // The credit half of a split booking is allocated against this. Not a
    // gateway — it is the customer's own balance — but an allocation needs a
    // method to point at, and reports group by it.
    { name: "Credits", code: "credits", channel: "system" },
  ];
```

The loop below it is an idempotent `upsert`, so existing databases pick the row up with `pnpm db:seed` and nothing else is touched. **Run `pnpm db:seed` before the tests in Step 4**, or `findUniqueOrThrow({ where: { code: "credits" } })` will throw against a real database.

- [ ] **Step 4: Run the tests and watch them pass**

Run: `pnpm vitest run lib/core/bookings.test.ts`
Expected: PASS.

- [ ] **Step 5: Verify the whole suite**

Run: `pnpm test && pnpm exec tsc --noEmit && pnpm lint`
Expected: all pass. Existing credits-path and ABA-path tests must be untouched — if one now fails, the waterfall has changed behaviour for a non-split booking and the implementation is wrong.

- [ ] **Step 6: Commit**

```bash
git add lib/core/bookings.ts lib/core/bookings.test.ts
git commit -m "Compute the credits/bank split at booking creation"
```

---

### Task 5: Settlement debits the credits and closes the allocations

**Files:**
- Modify: `lib/core/payments.ts` — the `payment.purpose === "booking"` branch of `settlePayment` (line 527)
- Test: `lib/core/payments.test.ts`

**Interfaces:**
- Consumes: the allocation rows written in Task 4.
- Produces: no new exports. Behaviour only.

- [ ] **Step 1: Write the failing tests**

Add to `lib/core/payments.test.ts`:

```ts
describe("settlePayment — a split booking", () => {
  beforeEach(resetMocks);

  /* The credit half is spent here and nowhere else, in the same transaction
   * that confirms the booking: either the customer gets their court and pays
   * both halves, or neither happens. */
  it("debits the promised credit and confirms the booking in one transaction", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", bookingId: BigInt(9), amount: 9 }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0 });
    paywayMocks.mapStatusCode.mockReturnValue("confirmed");
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txBookingPaymentAllocation.findMany.mockResolvedValue([
      { id: BigInt(1), amount: 15, paymentMethod: { code: "credits" } },
      { id: BigInt(2), amount: 9, paymentMethod: { code: "khqr" } },
    ]);

    const result = await settlePayment("TP-1");

    expect(result.settled).toBe(true);
    expect(txCustomer.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ creditBalance: { gte: 15 } }),
      }),
    );
    expect(txBookingPaymentAllocation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "confirmed" } }),
    );
  });

  /* The concurrency case: the customer started two split bookings against the
   * same balance and the other one settled first. Confirming this booking
   * would hand over a court for less than it cost, so it is left alone and
   * the bank money becomes credit — the same posture this file already takes
   * when a hold has lapsed. */
  it("credits the customer instead of confirming when the balance is gone", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", bookingId: BigInt(9), amount: 9 }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0 });
    paywayMocks.mapStatusCode.mockReturnValue("confirmed");
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txBookingPaymentAllocation.findMany.mockResolvedValue([
      { id: BigInt(1), amount: 15, paymentMethod: { code: "credits" } },
      { id: BigInt(2), amount: 9, paymentMethod: { code: "khqr" } },
    ]);
    // The balance guard matches nothing — debitCustomerCreditTx throws.
    txCustomer.updateMany.mockResolvedValue({ count: 0 });

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBe("credit");
    // Credited for what the bank actually took, which is bankDue.
    expect(txCreditHistoryLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ amount: 9 }) }),
    );
  });

  /* A booking with no allocations is a plain ABA booking. Nothing about its
   * settlement may change. */
  it("leaves a booking with no allocations exactly as it was", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", bookingId: BigInt(9), amount: 35 }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0 });
    paywayMocks.mapStatusCode.mockReturnValue("confirmed");
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txBookingPaymentAllocation.findMany.mockResolvedValue([]);

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBe("booking");
    expect(txCustomer.updateMany).not.toHaveBeenCalled();
  });
});
```

Add `txBookingPaymentAllocation: { findMany: vi.fn(), updateMany: vi.fn() }` and `txCustomer: { updateMany: vi.fn(), findUniqueOrThrow: vi.fn() }` to the `vi.hoisted` block and to the object handed to the `$transaction` callback in `resetMocks`, following the existing `txBooking` pattern exactly. Give `txCustomer.updateMany` a default of `{ count: 1 }` and `txCustomer.findUniqueOrThrow` a default returning `{ creditBalance: 0 }` in `resetMocks`, and `txBookingPaymentAllocation.findMany` a default of `[]` so existing tests are unaffected.

- [ ] **Step 2: Run the tests and watch them fail**

Run: `pnpm vitest run lib/core/payments.test.ts`
Expected: FAIL — `txCustomer.updateMany` never called, because settlement does not debit yet.

- [ ] **Step 3: Implement**

In the `claimedBooking.count > 0` branch (line 540), before returning, settle the credit half:

```ts
      if (claimedBooking.count > 0) {
        // The hold was still valid. A plain ABA booking is done here — it
        // creates a payments row and does not touch the credit ledger
        // (ARCHITECTURE.md line 102). A SPLIT booking has one more half to
        // settle: the credit it promised at creation but never spent.
        const allocations = await tx.bookingPaymentAllocation.findMany({
          where: { bookingId: payment.bookingId!, status: "pending" },
          include: { paymentMethod: true },
        });
        const creditAllocation = allocations.find(
          (a) => a.paymentMethod.code === "credits",
        );

        if (creditAllocation) {
          try {
            await debitCustomerCreditTx(
              tx,
              payment.customerId,
              Number(creditAllocation.amount),
              { action: "Booking payment — credit portion", bookingId: payment.bookingId! },
            );
          } catch {
            // The balance is gone — spent by another booking that settled
            // first. Confirming would hand over a court for less than it
            // cost, so this booking is left unconfirmed and the bank money
            // becomes credit instead. Throwing here would roll back the
            // whole transaction and leave the payment claimable forever.
            await tx.booking.updateMany({
              where: { id: payment.bookingId! },
              data: { status: "pending" },
            });
            await topUpCustomerCreditTx(tx, payment.customerId, Number(payment.amount), {
              action: "Booking payment credited — credit balance spent elsewhere",
              paymentId: payment.id,
            });
            return {
              settled: true,
              reason: "settled" as SettleReason,
              status: "confirmed",
              settledAs: "credit" as SettledAs,
            };
          }

          await tx.bookingPaymentAllocation.updateMany({
            where: { bookingId: payment.bookingId!, status: "pending" },
            data: { status: "confirmed" },
          });
        }

        return {
          settled: true,
          reason: "settled" as SettleReason,
          status: "confirmed",
          settledAs: "booking" as SettledAs,
        };
      }
```

Import `debitCustomerCreditTx` from `./customers` at the top of the file if it is not already imported.

- [ ] **Step 4: Run the tests and watch them pass**

Run: `pnpm vitest run lib/core/payments.test.ts`
Expected: PASS, including every pre-existing test in the file.

- [ ] **Step 5: Verify the whole suite**

Run: `pnpm test && pnpm exec tsc --noEmit && pnpm lint`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add lib/core/payments.ts lib/core/payments.test.ts
git commit -m "Debit the credit half of a split booking at settlement"
```

---

### Task 6: The API decides, and reports what it decided

**Files:**
- Modify: `app/api/customer/bookings/route.ts` — the schema at line 23 and the POST handler
- Test: `app/api/customer/bookings/route.test.ts`

**Interfaces:**
- Consumes: `createCustomerBooking`'s `creditApplied`/`bankDue` (Task 4), `createBookingPayment`'s `amount` (Task 3).
- Produces: the response shape Task 7 renders — `{ booking, payment?, breakdown? }`.

- [ ] **Step 1: Write the failing tests**

Add to `app/api/customer/bookings/route.test.ts`:

```ts
describe("POST /api/customer/bookings — the credits waterfall", () => {
  /* The client no longer chooses. It cannot: the balance that decides is read
   * server-side, inside the booking transaction. */
  it("ignores a paymentMethod sent by the client", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "pending",
      subTotal: 24, discountTotal: 0, total: 24,
      creditApplied: 15, bankDue: 9,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-1", amount: 9, expiresAt: new Date("2026-09-17T12:10:00.000Z"),
    });

    await post(bookingBody({ paymentMethod: "credits", paymentOption: "abapay_khqr_deeplink" }));

    // Called for the remainder, regardless of what the client asked for.
    expect(createBookingPaymentMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ amount: 9 }),
      BigInt(42),
    );
  });

  it("returns the breakdown the server actually applied", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "pending",
      subTotal: 24, discountTotal: 0, total: 24,
      creditApplied: 15, bankDue: 9,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-1", amount: 9, expiresAt: new Date("2026-09-17T12:10:00.000Z"),
    });

    const body = await (await post(bookingBody({ paymentOption: "abapay_khqr_deeplink" }))).json();

    expect(body.breakdown).toEqual({ total: 24, creditApplied: 15, bankDue: 9 });
  });

  /* Credits covered everything: no checkout, and the response keeps the shape
   * the credits path has always returned. */
  it("opens no checkout when nothing is owed to the bank", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "confirmed",
      subTotal: 24, discountTotal: 0, total: 24,
      creditApplied: 24, bankDue: 0,
    });

    const body = await (await post(bookingBody({ paymentOption: "abapay_khqr_deeplink" }))).json();

    expect(createBookingPaymentMock).not.toHaveBeenCalled();
    expect(body.payment).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run the tests and watch them fail**

Run: `pnpm vitest run app/api/customer/bookings/route.test.ts`
Expected: FAIL — `createBookingPayment` called with the total, and `body.breakdown` undefined.

- [ ] **Step 3: Implement**

Drop `paymentMethod` from the schema:

```ts
// The customer no longer picks a method: the server applies promo, then
// credits, then bills whatever is left to the bank. `paymentOption` is still
// taken because the client cannot know in advance whether a checkout will be
// needed — the balance that decides is read server-side — so it is sent every
// time and used only when there is a remainder to charge.
const createBookingSchema = customerBookingInputSchema.extend({
  paymentOption: z.enum(["abapay_khqr", "abapay_khqr_deeplink"]).optional(),
});
```

Always create the booking on the ABA path so the waterfall runs, then branch on `bankDue`:

```ts
    const booking = await createCustomerBooking(bookingInput, BigInt(session.customerId), {
      paymentMethod: "aba",
    });

    if (booking.bankDue > 0) {
      const payment = await createBookingPayment(
        booking,
        { paymentOption: paymentOption ?? "abapay_khqr_deeplink", amount: booking.bankDue },
        BigInt(session.customerId),
      );
      return NextResponse.json(
        {
          booking: { id: booking.id.toString(), no: booking.no },
          payment: {
            tranId: payment.tranId,
            expiresAt: payment.expiresAt.toISOString(),
          },
          breakdown: {
            total: Number(booking.total),
            creditApplied: booking.creditApplied,
            bankDue: booking.bankDue,
          },
        },
        { status: 201 },
      );
    }

    return NextResponse.json(
      {
        booking: { id: booking.id.toString(), no: booking.no },
        breakdown: {
          total: Number(booking.total),
          creditApplied: booking.creditApplied,
          bankDue: 0,
        },
      },
      { status: 201 },
    );
```

Remove the now-dead `paymentMethod === "aba" && booking.status === "pending"` condition — `bankDue > 0` replaces it and carries the same meaning, since Task 4 made the hold conditional on `bankDue`.

- [ ] **Step 4: Run the tests and watch them pass**

Run: `pnpm vitest run app/api/customer/bookings/route.test.ts`
Expected: PASS. Existing tests in this file that assert the old response shape need their expectations updated to include `breakdown` — update them, do not delete them.

- [ ] **Step 5: Verify the whole suite**

Run: `pnpm test && pnpm exec tsc --noEmit && pnpm lint`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add app/api/customer/bookings/route.ts app/api/customer/bookings/route.test.ts
git commit -m "Apply the waterfall server-side and report the breakdown"
```

---

### Task 7: The payment step becomes one breakdown

**Files:**
- Modify: `app/(mini-app)/book/book-client.tsx` — the payment-method cards (around line 1369-1430), the summary rows (around line 1480), the Confirm button's disabled rule (line 1515-1521), and `confirmBooking` (line 669)
- Modify: `docs/DESIGN.md` — booking flow step 3, line 99

**Interfaces:**
- Consumes: the quote's `creditApplied`/`bankDue` (Task 2) and the API's `breakdown` (Task 6).
- Produces: nothing other tasks consume.

- [ ] **Step 1: Delete the payment-method choice**

Remove the two radio cards (Credits and KHQR/Bank) along with the `paymentMethod` state and `setPaymentMethod`, and the two `RadioDot` call sites at lines 1386 and 1421 that exist only for them.

**Keep the `RadioDot` component itself** — it is defined at line 84 and still used by the court-selection step at line 1333.

There is no method to choose any more, so `paymentMethod` disappears from `confirmBooking`'s request body as well.

- [ ] **Step 2: Render the breakdown from server numbers**

The payment step's summary card gains two rows between the promo row and the total. Follow the existing `SummaryRow` usage in this file exactly — same component, same props:

```tsx
{creditApplied > 0 ? (
  <SummaryRow label="Credits applied" value={`−$${creditApplied.toFixed(2)}`} />
) : null}
{bankDue > 0 ? (
  <SummaryRow label="Pay with ABA" value={`$${bankDue.toFixed(2)}`} />
) : null}
```

`creditApplied` and `bankDue` come from the quote response, not from arithmetic in this component. Where no quote has been fetched yet (no promo applied), fall back to computing them for **display only** with the same rule, and let the server's response correct the screen if it disagrees:

```tsx
// Display only. The server reads the balance inside the booking transaction
// and its numbers win — see the breakdown handling in confirmBooking.
const creditApplied = Math.min(me.customer.creditBalance, payable);
const bankDue = Math.round((payable - creditApplied) * 100) / 100;
```

Beneath the credits row, keep the existing "$X.XX left after" helper-text treatment, now computed as `me.customer.creditBalance - creditApplied`.

- [ ] **Step 3: Fix the Confirm button's disabled rule**

The `paymentMethod === "credits" && me.customer.creditBalance < payable` condition at line 1519 must go. There is no longer an insufficient-credits state — a short balance simply produces a bank remainder. Confirm is disabled only while `submitting`.

- [ ] **Step 4: Branch `confirmBooking` on the response, not on a chosen method**

```tsx
const res = await customerPost<{
  booking: { id: string; no: string };
  payment?: { tranId: string; expiresAt: string };
  breakdown: { total: number; creditApplied: number; bankDue: number };
}>("/api/customer/bookings", {
  ...selection,
  ...(appliedPromo ? { redeemCode: appliedPromo.code } : {}),
  paymentOption: ABA_PAYMENT_OPTION,
});

if (res.payment) {
  // A bank remainder is owed — same checkout flow as before, for bankDue.
  setBookingCheckout({
    tranId: res.payment.tranId,
    amount: res.breakdown.bankDue,
    bookingNo: res.booking.no,
    court: selectedCourt.code,
  });
  setStillConfirming(false);
  openExternal(checkoutBridgeUrl(window.location.origin, res.payment.tranId));
  return;
}

// Credits covered it all — confirmed already.
setReceipt({
  bookingNo: res.booking.no,
  court: selectedCourt.code,
  total: res.breakdown.total,
  paidVia: "credits",
});
setStep("booked");
globalMutate("/api/customer/bookings");
globalMutate("/api/customer/me");
```

- [ ] **Step 5: Update DESIGN.md step 3**

Replace the payment-method-radio description at `docs/DESIGN.md:99` with the waterfall: a promo-code input with inline APPLY, then the `summary-card` breakdown (court fee, promo discount when applied, credits applied when any, bank remainder when any, bold total), then `.cta` "CONFIRM BOOKING". State explicitly that there is no payment-method choice and why: credits always apply first, and the bank covers only what they cannot.

- [ ] **Step 6: Verify**

Run: `pnpm test && pnpm exec tsc --noEmit && pnpm lint && pnpm exec next build`
Expected: all pass, exit 0.

Then run the app and walk the three cases by hand, since none of this is unit-tested:
- a customer with $0 credit → only "Pay with ABA", full amount;
- a customer with credit below the total → both rows, and Confirm opens a checkout for the remainder;
- a customer with credit above the total → no ABA row, Confirm books instantly.

- [ ] **Step 7: Commit**

```bash
git add "app/(mini-app)/book/book-client.tsx" docs/DESIGN.md
git commit -m "Rebuild the payment step as a single waterfall breakdown"
```

---

### Task 8: The confirming screen and receipt tell the truth about both halves

**Files:**
- Modify: `app/(mini-app)/book/book-client.tsx` — the confirming screen copy and the receipt
- Modify: `docs/DESIGN.md` — the "Processing (KHQR only)" section, line 103

**Interfaces:**
- Consumes: `breakdown` from Task 6, carried on `bookingCheckout`.
- Produces: nothing.

- [ ] **Step 1: Carry the credit half onto the checkout state**

Add `creditApplied: number` to the `BookingCheckout` type and set it from `res.breakdown.creditApplied` in `confirmBooking`.

- [ ] **Step 2: Say what is still owed, and what is waiting on it**

On the confirming screen, when `bookingCheckout.creditApplied > 0`, the reassurance line becomes:

```tsx
<>
  Finish paying ${bookingCheckout.amount.toFixed(2)} in the ABA checkout.
  Your ${bookingCheckout.creditApplied.toFixed(2)} of credits are applied
  when it completes.
</>
```

Otherwise it keeps today's copy. The second sentence matters: the credits have not left the customer's balance yet, and a screen implying they have would be a lie the customer can check.

- [ ] **Step 3: Show both halves on the receipt**

When the booking split, the receipt's paid-via line becomes two `SummaryRow`s — `Credits` at `−$X.XX` and `ABA` at `$Y.YY` — instead of the single "paid with credits" line. Reuse the existing rows; add no new component.

- [ ] **Step 4: Rewrite DESIGN.md's Processing section**

It currently documents the embedded full-page iframe of `checkoutUrl` and the "Open ABA app to pay" overlay button. **Both were removed.** Replace it with what the screen actually is now:

- the Mini App opens `/pay/open?tranId=…` through Telegram's `openLink`, leaving the WebView entirely;
- that route serves a page which fires ABA's deeplink (`intent://` on Android with a Play Store fallback, `abamobilebank://` elsewhere) and offers PayWay's checkout as "Pay with QR instead";
- the reason the hand-off cannot be PayWay's: every route to the app in their checkout bundle ends in `window.parent.postMessage({openApp})`, which does nothing when their page is the top-level document;
- the Mini App meanwhile shows the confirming screen and polls, and for a split booking says what is still owed.

- [ ] **Step 5: Verify**

Run: `pnpm test && pnpm exec tsc --noEmit && pnpm lint && pnpm exec next build`
Expected: all pass, exit 0.

Walk a split booking end to end on staging: confirm, pay the remainder in ABA, and check that the balance drops by exactly `creditApplied` **only after** the payment settles, and that the receipt shows both halves.

- [ ] **Step 6: Commit**

```bash
git add "app/(mini-app)/book/book-client.tsx" docs/DESIGN.md
git commit -m "Show both halves of a split payment while confirming and on the receipt"
```

---

## Verification after the last task

- [ ] `pnpm test` — all suites green
- [ ] `pnpm exec tsc --noEmit` — exit 0
- [ ] `pnpm lint` — exit 0
- [ ] `pnpm exec next build` — exit 0
- [ ] `pnpm exec prisma migrate status` — schema up to date (no migration is expected in this plan; if one appeared, something went wrong)
- [ ] Manual: the three payment cases from Task 7 Step 6
- [ ] Manual: a split booking settles and debits credits only on settlement (Task 8 Step 5)
- [ ] Manual: cancel a settled split booking and confirm the refund equals `total`, not `total + creditApplied`

## Open question to resolve during Task 3

The spec flags it and it is cheapest to answer here: **does PayWay enforce a minimum transaction amount above `$0.01`?** Open a sandbox checkout for `$0.03` using the probe pattern in `lib/payments/payway.ts`'s `createTransaction`. If it is rejected, `splitPayment` needs a floor rule — most likely letting credits absorb the whole total when the remainder would fall below the minimum — and that is a change to Task 1 with its own test.
