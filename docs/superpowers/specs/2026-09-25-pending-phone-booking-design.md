# Pending (Pay Later) Walk-in Bookings — Design

**Date:** 2026-09-25
**Status:** Approved in chat, awaiting written-spec review

## Goal

Staff can take a booking by **phone** without payment: it is saved as
`pending`, holds the court, and is **confirmed when the customer pays** at
the desk — which may be before, during, or after the session ("pay then
play" or "play then pay").

## Decisions (from the user, 2026-09-25)

- Created from the normal New Booking drawer (Live Courts slot click or New
  Booking) — payment is **not required** for a pending booking.
- The court is **held until staff act**: a staff pending booking never
  auto-expires.
- Confirming records how they paid (**Cash / KHQR**, optional Reference ID),
  at any time.
- The **Credit** switch and **Reference ID** always display and work as they
  do for Cash/KHQR — never hidden for Pay later (user, 2026-09-25).
- Pending bookings **can be cancelled** (frees the court; nothing to refund).
- On Live Courts a pending booking looks **the same as booked**.

## Current state (verified in code)

- Staff walk-ins are always created `confirmed` with a counter payment method.
- `pending` today means a Mini App booking holding for ABA: it has
  `holdExpiresAt`, and `expireStaleBookingHolds` sweeps
  `status: "pending" AND holdExpiresAt < now` to `expired`. A booking with
  `holdExpiresAt = null` is never swept.
- Live Courts shows every non-cancelled booking's slots as taken
  (`lib/core/live-courts.ts:97`) — pending included — and counts only
  `confirmed`/`completed` in its stats (`:176`). The payments report is
  scoped to `confirmed` (`lib/core/reports.ts:105`). So pending money is
  already excluded everywhere; no change needed there.
- `updateBooking` edits a pending booking like any other.
- `cancelBooking` claims only `status: "confirmed"`; the drawer's
  `canCancelBooking` mirrors it.

## Design

### What makes a booking a "staff pending" booking

`status = "pending"`, `createdBy != null` (staff-made), `holdExpiresAt =
null`. Defined once as a pure helper
`isStaffPendingBooking(booking)` and used by every rule below — so a Mini App
booking waiting on ABA (`createdBy = null`, has `holdExpiresAt`) can never be
confirmed or cancelled by hand, which would skip or race its payment.

### 1. Create (New Booking drawer)

- Payment Method gains a third option: `[ Cash ] [ KHQR ] [ Pay later ]`.
  Cash stays the default (counter speed); staff tap **Pay later** for a phone
  booking.
- With **Pay later** the whole form stays as it is — the Credit switch,
  credit amount and Reference ID display and work normally.
- Server: `walkInBookingInputSchema` accepts `paymentMethod: "pay_later"`
  (create only) and `remainderPaymentMethod: "pay_later"` (credit + pay
  later). `createWalkInBooking`:
  - **Pay later, no credit:** `status: "pending"`, `holdExpiresAt: null`,
    `paymentMethodId: null`, no debit, no allocations.
  - **Credit + Pay later:** the credit is debited now (as today, with the
    chosen amount); if it covers the total the booking is `confirmed` as
    today; otherwise `status: "pending"`, `holdExpiresAt: null`,
    `paymentMethodId` = credits (as for today's counter split), and **one**
    allocation row — credits `confirmed` for the amount spent. The remainder
    row is written at Mark as Paid, once its method is known
    (`BookingPaymentAllocation.paymentMethodId` is required, so it can't be
    written without one).
  - Promo applies either way; Reference ID is saved as typed.

### 2. Mark as Paid (confirm)

- Opening a staff pending booking shows the status badge **Pending** and the
  footer `[Cancel Booking]   [Edit] [Mark as Paid]`.
- **Mark as Paid** opens a small dialog: Payment Method * `[Cash] [KHQR]`,
  Reference ID (optional) → **Confirm & mark paid**.
- The dialog shows what is due: the total, less any credit already spent
  at creation.
- Server: `PATCH /api/admin/bookings/[id]` with
  `{ status: "confirmed", paymentMethod: "cash" | "khqr", paymentReference? }`
  → `confirmPendingBooking(id, input, staffId)`, one transaction: a
  conditional claim `updateMany({ where: { id, status: "pending", createdBy:
  { not: null }, holdExpiresAt: null }, data: { status: "confirmed",
  paymentMethodId, paymentReference, updatedBy } })` (`count === 0` → 409
  "This booking is no longer pending."). If credit was spent at creation, the
  booking keeps `paymentMethodId` = credits and a confirmed remainder
  allocation is written on the chosen method for `total − credit spent`.
  Allowed at any time — before, during or after the session.
- No further credit at confirm.

### 3. Edit while pending

- **Edit** works as today (read-only → Edit → Save/Discard). The payment
  section shows **Pay later** selected and locked; saving keeps the booking
  `pending` with no payment method. Paying is only through **Mark as Paid**.

### 4. Cancel while pending

- `canCancelBooking` becomes true for `confirmed` **or** a staff pending
  booking. `cancelBooking` claims `status in ["confirmed", "pending"]` but, for
  `pending`, only when it is a staff pending booking (`createdBy != null`,
  `holdExpiresAt = null`). Slots are released as today. No automatic refund,
  as for every staff cancel — so credit spent on a credit + Pay later booking
  stays spent unless staff adjust it by hand. Opt-in (`allowStaffPending`) so
  the Mini App's self-service cancel can't cancel a staff phone booking.

### 5. Unchanged

Mini App bookings and ABA holds, the expiry sweep, Live Courts grid and
stats, reports, the Telegram confirmation (staff bookings are excluded).

## Testing (tests first)

- `isStaffPendingBooking`: staff pending ✓; Mini App ABA hold ✗; confirmed ✗.
- `createWalkInBooking` with `pay_later`: writes `pending`, no hold expiry,
  no payment method, no debit/allocations; promo still applied.
- `createWalkInBooking` with credit + `pay_later` remainder: debits the
  chosen credit, stays `pending`, writes one confirmed credit allocation;
  credit covering all → `confirmed`.
- `confirmPendingBooking`: confirms with Cash/KHQR + reference; after a
  credit + pay-later create, writes the remainder allocation on the chosen
  method and keeps the credits method; 409 when not pending / Mini App hold /
  already confirmed; requires cash or khqr.
- `cancelBooking`: cancels a staff pending booking; still refuses a Mini App
  ABA hold.
- `updateBooking` on a staff pending booking keeps it pending with no method.
- Routes: POST accepts `pay_later`; PATCH `status: "confirmed"` calls
  confirm; auth unchanged.
- Drawer pure helpers: which footer buttons show for a pending booking;
  Pay later with/without credit → what is sent.

## Risks

- A forgotten pending booking holds its court indefinitely (by design).
  Staff see it on Live Courts like any booking and in Bookings under the
  existing **Pending** status filter.
- `pay_later` is a request value only — nothing is stored under that name.

## Amendment (2026-09-25, later): no "Pay later" button

The user removed the Pay later option. Payment Method is now **optional and
starts unselected** (no longer pre-set to Cash):

- No method picked on a new booking → pending ("pay later"). With credit on,
  the credit is spent now and the rest is pending; credit covering all →
  confirmed. Tapping the picked method again un-picks it.
- The drawer sends the server's existing `pay_later` for "no method"
  (`createPaymentFields`), so the server and its rules are unchanged.
- A pending booking opened later shows no method selected, locked, with the
  hint to use Mark as Paid.
