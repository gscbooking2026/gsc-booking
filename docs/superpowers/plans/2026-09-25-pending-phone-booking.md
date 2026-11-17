# Pending (Pay Later) Walk-in Bookings — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can save a phone booking as `pending` ("Pay later"), then confirm it with **Mark as Paid** (Cash/KHQR) at any time, or cancel it.

**Architecture:** A request-only payment choice `pay_later` on the walk-in schema; `createWalkInBooking` writes `pending` with no hold expiry for it (credit, if used, is spent now and only the remainder is deferred). A pure `isStaffPendingBooking` guards every manual transition. New `confirmPendingBooking` (PATCH `status: "confirmed"`), and `cancelBooking` widened to staff pending bookings. Drawer: a "Pay later" option, a locked payment group while pending, and a Mark as Paid dialog.

**Tech Stack:** Next.js 16 route handlers, Prisma, zod, React 19 + Base UI dialog components, Vitest (node env).

**Spec:** `docs/superpowers/specs/2026-09-25-pending-phone-booking-design.md`

## Global Constraints

- "Staff pending" = `status === "pending" && createdBy != null && holdExpiresAt == null` — `isStaffPendingBooking`, used by every manual confirm/cancel rule. A Mini App ABA hold must never be confirmed or cancelled by hand.
- Staff pending bookings never get `holdExpiresAt` (never swept).
- `pay_later` is request-only; never stored. `paymentMethodIdForCode("pay_later")` → `null`.
- Credit + Pay later: credit debited at create; covers all → `confirmed`; else `pending` with ONE confirmed credits allocation; the remainder allocation is written at Mark as Paid.
- Mark as Paid: Cash or KHQR only; allowed any time; conditional claim → 409 if no longer pending.
- Staff cancel of a pending booking: no automatic refund (same as today's staff cancel).
- Credit switch and Reference ID always display and work, for every payment option.
- Do not commit. pnpm; `npx tsc --noEmit -p .`, `pnpm lint`, `pnpm test`.

## Review Focus

1. Mark as Paid racing a Cancel (two staff) → exactly one wins; the other gets 409.
2. Mark as Paid on a Mini App booking waiting for ABA (hand-crafted PATCH) → refused 409.
3. Credit + Pay later, then the booking is edited to a cheaper/pricier session before Mark as Paid → remainder = current total − credit spent.
4. Edit Booking of a CONFIRMED booking must not offer Pay later (can't un-pay).
5. Pending booking with credit spent, then cancelled → credit stays spent (no auto refund) — consistent with today; surfaced to the user.

---

### Task 1: `isStaffPendingBooking` + create path (`lib/core/bookings.ts`)

**Files:** `lib/core/bookings.ts` (schema ~L135-142, `paymentMethodIdForCode` ~L280, `createWalkInBooking` options/status/allocations), `lib/core/bookings.test.ts`, `app/api/admin/bookings/route.ts`, `app/api/admin/bookings/route.test.ts`.

**Produces:**
- `export const WALKIN_PAY_LATER_CODE = "pay_later" as const;`
- `export function isStaffPendingBooking(b: { status: string; createdBy: unknown; holdExpiresAt: unknown }): boolean`
- `createWalkInBooking(input, createdById, options?: { …existing…, payLater?: boolean })`

Steps (TDD):
1. Tests: `isStaffPendingBooking` (staff pending ✓, ABA hold ✗, confirmed ✗, Mini App pending with null hold but createdBy null ✗). `createWalkInBooking` with `paymentMethod: "pay_later"` + `{ payLater: true }` → `txBooking.create` data `status: "pending"`, `holdExpiresAt: null`, `paymentMethodId: null`; no `debitMock`; no allocations. Credit + pay later (`paymentMethod: "credits"`, `remainderPaymentMethod: "pay_later"`, `{ counterSplitWithCredit: true, payLater: true }`, balance 15, total 24) → debit 15, status `pending`, exactly one allocation (credits, 15, confirmed). Credit covering all (balance 40) → `confirmed`. Route: POST `pay_later` → `createWalkInBooking(…, { counterSplitWithCredit: false, payLater: true })`; credits + remainder pay_later → `{ counterSplitWithCredit: true, payLater: true }`.
2. Run → FAIL.
3. Implement:
   - `WALKIN_PAY_LATER_CODE`; schema: `paymentMethod: z.enum([...WALKIN_SETTLEMENT_METHOD_CODES, WALKIN_PAY_LATER_CODE])`, `remainderPaymentMethod: z.enum([...WALKIN_PAYMENT_METHOD_CODES, WALKIN_PAY_LATER_CODE])`.
   - `paymentMethodIdForCode`: `if (!code || code === WALKIN_PAY_LATER_CODE) return null;`
   - `isStaffPendingBooking` exported pure.
   - In `createWalkInBooking`: `const staffPending = Boolean(options?.payLater) && !(options?.counterSplitWithCredit && bankDue === 0);` → `status: holdForPayment || staffPending ? "pending" : "confirmed"` (holdExpiresAt unchanged: only `holdForPayment`). In the split allocation block, when `input.remainderPaymentMethod === WALKIN_PAY_LATER_CODE`, write only the credits row (`confirmed`).
   - Route POST: `payLater: parsed.data.paymentMethod === WALKIN_PAY_LATER_CODE || parsed.data.remainderPaymentMethod === WALKIN_PAY_LATER_CODE`.
4. Run → PASS; full `pnpm test`.

### Task 2: `confirmPendingBooking` + PATCH

**Files:** `lib/core/bookings.ts`, `lib/core/bookings.test.ts`, `app/api/admin/bookings/[id]/route.ts` (+ test if present, else route covered by core tests).

**Produces:** `export const confirmPendingInputSchema` (`{ status: z.literal("confirmed"), paymentMethod: z.enum(WALKIN_PAYMENT_METHOD_CODES), paymentReference?: string|null }`); `export async function confirmPendingBooking(id: bigint, input: ConfirmPendingInput, updatedById: bigint | null)`.

1. Tests: confirms a staff pending booking (updateMany where `{ id, status: "pending", createdBy: { not: null }, holdExpiresAt: null }`, data `status: "confirmed"`, `paymentMethodId` = cash id, `paymentReference`, `updatedBy`); after credit + pay later (a confirmed credits allocation of 15, total 24) keeps the credits `paymentMethodId` and writes one confirmed allocation on the chosen method for 9; 409 when claim count 0; 404 when missing; 409 for an ABA hold (not staff pending).
2. Run → FAIL.
3. Implement in one `prisma.$transaction`: read `{status, createdBy, holdExpiresAt, total, paymentMethodId, paymentAllocations: {status, amount, paymentMethod: {code}}}`; 404 / 409 via `isStaffPendingBooking`; `creditSpent` = sum of confirmed credits allocations; conditional `updateMany` (409 on 0) with `paymentMethodId: creditSpent > 0 ? booking.paymentMethodId : method.id`, reference only if provided; if `creditSpent > 0` create the remainder allocation `roundToCents(total − creditSpent)` `confirmed`. PATCH: check `confirmPendingInputSchema` right after the cancel schema.
4. Run → PASS.

### Task 3: Cancel a staff pending booking

**Files:** `lib/core/bookings.ts` (`cancelBooking`), tests; drawer `canCancelBooking`.

1. Tests: `cancelBooking` claim `where` is `{ id, OR: [{ status: "confirmed" }, { status: "pending", createdBy: { not: null }, holdExpiresAt: null }] }`; message on 0 → "Only a confirmed or pay-later booking can be cancelled this way."; drawer `canCancelBooking("pending", { createdBy: "3", holdExpiresAt: null })` true, ABA hold false, existing cases unchanged (optional second arg).
2. Implement; run.

### Task 4: Drawer — Pay later option, pending edit lock, Mark as Paid

**Files:** `app/admin/(dashboard)/_components/walkin-drawer.tsx`, `walkin-drawer.test.ts`.

1. Pure helpers + tests:
   - `paymentOptionsFor(mode: "create" | "view" | "edit", staffPending: boolean)` → create: Cash, KHQR, Pay later; edit/view of a confirmed booking: Cash, KHQR; staff pending: Cash, KHQR, Pay later (group locked).
   - `amountDueOnMarkPaid(total: number, creditUsed: number)` → `roundToCents(max(total − creditUsed, 0))`.
2. Wire:
   - `PaymentMethodChoice` gains `"pay_later"`; options from `paymentOptionsFor`.
   - `EditableBooking` gains `createdBy: string | null`, `holdExpiresAt: string | null`; `staffPending = !!editBooking && isStaffPendingBooking(editBooking)`.
   - `formFromBooking`: a staff pending booking with no method seeds `paymentMethod: "pay_later"` (credits stays credits).
   - `paymentMethodLocked` also when `staffPending`.
   - Save: remainder may be `pay_later` (the `canSave` remainder check accepts it).
   - Footer (view mode, staff pending): `[Cancel Booking]   [Edit] [Mark as Paid]`.
   - Mark as Paid dialog (nested AlertDialog): Amount due, Payment Method `[Cash] [KHQR]` (required), Reference ID (optional) → PATCH `{ status: "confirmed", paymentMethod, paymentReference }` → toast "Marked as paid.", revalidate booking key, `onOpenChange(false)`, `onSaved()`; error → toast.
3. `npx tsc`, `pnpm lint`, `pnpm test`.

### Task 5: Full verification

`npx tsc --noEmit -p . && pnpm lint && pnpm test`; then the user's manual pass: phone booking via Pay later from a Live Courts slot; credit + Pay later; Mark as Paid (Cash/KHQR) before and after the session; cancel a pending booking; confirmed bookings don't offer Pay later.

---

## Amendment tasks (2026-09-25): promo + credit in Mark as Paid

User decisions: keep an existing promo (no second code); more credit allowed up to what's due; dialog as sketched (Promo · Credit for real customers · Due now · Payment Method required only when due > 0 · Reference ID).

### Task A1: `confirmPendingBooking` — promo and credit (server, TDD)

- `confirmPendingInputSchema`: `paymentMethod` becomes optional/nullable; add `redeemCode` (trim/upper, optional), `useCredit` (boolean, optional), `creditAmount` (number, optional/nullable).
- Outside the tx: `findCouponByCode(redeemCode)` (unknown → 422 "That code isn't valid."); method lookup only if given.
- In the tx, after the claim and the post-claim read (`branchId, subTotal, total, couponId, customerId, customer {uuid, creditBalance}, allocations`):
  1. Promo: booking already has `couponId` → 422 "This booking already has a promo code."; else `lockAndCountCouponUses` + `applyCoupon(candidate, { branchId, subTotal, ...uses })` (refusal → 422 with its reason); update `couponId, discountTotal, total = subTotal − discount`; create the coupon redemption (as create does).
  2. `due = max(total − credit already spent, 0)`.
  3. Credit (`useCredit`): walk-in placeholder → 422; `resolveCreditSpend(due, balance, creditAmount)` (refusals worded as `counterCreditSpend`); 0 → 422 "This customer has no credit balance to pay with."; `debitCustomerCreditTx(… "Booking payment", bookingId)`.
  4. `rest = due − creditNow`; `rest > 0` and no method → 422 "Choose how the rest was paid."
  5. Records: no credit at all → `paymentMethodId = method`. Any credit → `paymentMethodId = credits`; a confirmed credits allocation for `creditNow` (> 0); a confirmed allocation on `method` for `rest` (> 0).
  Every 422 is thrown after the claim, so the whole transaction (claim included) rolls back.
- Tests: promo applied + redemption + new total; existing promo → 422; invalid code → 422; credit now (partial / covers all → no method needed); credit on top of earlier credit; placeholder → 422; rest without method → 422; plain cash unchanged.

### Task A2: drawer dialog (TDD for the numbers)

- Pure `markPaidSummary({ total, creditUsedBefore, promoDiscount, creditNow })` → `{ dueBeforeCredit, dueNow }` (cents, never negative) + tests.
- Dialog: promo field + Apply (quote endpoint, as New Booking) — hidden when the booking has a coupon (show it instead); Credit switch + amount + Max for a real customer with balance (`maxCreditFor(balance, dueBeforeCredit)`, `drawerCredit`); Due now; Payment Method required only when `dueNow > 0`; Reference ID. PATCH body adds `redeemCode`, `useCredit`, `creditAmount` (null at Max).
