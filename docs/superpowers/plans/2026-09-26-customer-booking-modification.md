# Customer Booking Modification — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mini App customers modify their own confirmed booking (date/time, duration, court) up to 2 h before it starts, max 2 times; pay the difference (credit, then ABA KHQR) or get it refunded to credit.

**Architecture:** New module `lib/core/booking-modifications.ts` (eligibility, pricing via the existing `priceBooking`, request, apply). A `BookingModification` row records each request; a pay-more request creates a `purpose: "modification"` Payment and is applied in `settlePayment` after the claim (credit if the new slot was taken). Slot swap = delete old + insert new in one transaction; the `(courtId, slotDate, hour)` unique index is the final "taken" guard. Mini App: `ownBookingId` on availability, a Modify screen, Modify (n/2) on booking cards.

**Tech Stack:** Next.js 16, Prisma (+ hand-written additive migration), zod, React 19, vitest (node).

**Spec:** `docs/superpowers/specs/2026-09-26-customer-booking-modification-design.md`

## Global Constraints

- Eligible: `createdBy == null`, `status === "confirmed"`, original start ≥ 2 h away (`CUSTOMER_CANCELLATION_WINDOW_HOURS`, `bookingSlotStartsAt`), `modificationCount < 2` (`MAX_BOOKING_MODIFICATIONS`), no `pending` modification for the booking.
- New session: same branch & court type as the current court; court `active`; hours open/priced/not blocked (`priceBooking`); not in the past; different from current.
- Price: `newSubTotal` from `priceBooking` with the booking's `pricingMode`, `peopleCount`, rate tier from the new date; `newDiscountTotal = min(discountTotal, newSubTotal)`; `difference = newTotal − total` (cents).
- ≤ 0 → apply now + refund |diff| to credit ("Booking modification refund"). > 0 → credit first; covered → apply now (debit); else pending + ABA for `bankDue`, credit debited only when applied.
- Apply is one transaction; unique-slot violation → "taken". In settlement, "taken"/not-confirmed/cap → refund ABA amount to credit, status `credited`, booking unchanged, no debit.
- Telegram "BOOKING UPDATED" after `applied` (never throws).
- Migration additive only; the user runs `pnpm exec prisma migrate deploy`. Run `pnpm exec prisma generate` locally for types. No commits.

## Review Focus

1. Poll and ABA push-back both settling a modification payment → applied once (claim winner), count +1 once.
2. New slot taken during payment → customer credited the ABA amount, credit part never debited, original slots intact.
3. Booking cancelled (or already at 2/2 via another path) while a modification payment is pending → credited, not applied.
4. A cheaper modification → exact refund, `modificationCount` +1, coupon redemption amount follows the clamped discount.
5. Customer A cannot modify/quote/see-as-free customer B's booking (ownership on every route incl. availability `ownBookingId`).

## Tasks

1. **Schema + migration**: `Booking.modificationCount`, `BookingModification` model, relation from Booking/Payment; SQL migration `20260926100000_add_booking_modifications`; `prisma generate`.
2. **Eligibility + pricing (pure + quote)**: `MAX_BOOKING_MODIFICATIONS`, `modificationEligibility(booking, now)` (pure, tested), `quoteModification(bookingId, customerId, input)` (tests with mocked prisma).
3. **Apply + request**: internal `applyModificationTx(tx, modification, { debitCredit })`; `requestModification(...)` for ≤0 / credit-covers / pending+ABA (reuses `createTransaction` via a new `createModificationPayment`); tests.
4. **Settlement**: `claimableStatesFor("modification")`; `settlePayment` purpose branch → apply or credit; `settledAs: "modification"`; poll route returns it; tests.
5. **Telegram**: `notifyBookingModified(bookingId, { difference })` + formatter tests.
6. **Routes**: `POST /api/customer/bookings/[id]/modify/quote`, `POST /api/customer/bookings/[id]/modify`; availability `ownBookingId`; customer bookings GET adds `modificationCount`, `canModify`, `modifyReason`; tests.
7. **Mini App UI**: Modify (n/2) on cards; `/bookings/[id]/modify` screen (date → duration → start → court, summary, confirm, ABA sheet, result); pure helpers tested.
8. **Full verification** + final review.
