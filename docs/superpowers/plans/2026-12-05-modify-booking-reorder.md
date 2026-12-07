# Modify Booking Reorder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the Mini App Modify screens the same step order as booking:
① date · duration · court, then ② time, then ③ add-ons and ④ the change
summary, which are unchanged.

**Architecture:** Add two pure helpers to `app/(mini-app)/_lib/modify-booking.ts`
for the time step: the free starts for one court, and whether a start is still
free. Build them on the booking wizard's `freeStartMarks` and on Modify's own
`withOwnSlotsFree` / `startsTooSoon`. Then rework the first two steps of
`modify-client.tsx` to match booking's step 1 and step 2 markup. The quote,
payment, polling and summary code are not touched.

**Tech Stack:** Next.js (repo version: read AGENTS.md and
`node_modules/next/dist/docs/` before using Next APIs), React, SWR, Vitest,
lodash-es.

**Spec:** `docs/superpowers/specs/2026-12-05-modify-booking-reorder-design.md`

## Global Constraints
- **Do not commit, stage or stash.** The user reviews uncommitted changes.
- Make the minimal change only. Modify's rules and money stay exactly as they
  are:
  - Mini App only, paid bookings, at most 2 changes, closing 2 hours before the
    session, the same booking number;
  - the difference is paid by KHQR or credit, or returned to credit;
  - the add-ons and promo handling don't change;
  - the server code is not touched at all.
- Court type stays locked to the booking's current type.
- The step indicator reads "STEP {n} OF {total}": 4 with add-ons, 3 without,
  as today.
- Step 1 has the duration stepper card (grey `−`, blue `+`, large duration),
  with **no price line** and only min/max limits. The hint
  `book.court.durationHint` sits under the card.
- Step 1 court cards are **single select** (a radio dot). The current court
  shows `modify.currentCourt`; the others show `book.court.perHour`. They are
  not greyed for availability.
- The booking's own current hours count as free (`withOwnSlotsFree`).
- Step 2 copy reuses the booking keys `book.time.heading`,
  `book.time.allCourtsHint`, `book.time.endsOne` and `book.time.noneFreeOne`.
  Add no new text keys unless one is missing.
- A 409 on Confirm or Pay goes to step 2 and clears the start time.

## Review Focus
1. **Moving within the booking's own hours** (5–6 PM → 5–7 PM on the same
   court and date): 5:00 PM must be offered. Pinned in Task 1.
2. **Switching court in step 1** to one where the current start isn't free:
   the start is cleared, and step 2 Continue is disabled until a new time is
   picked. Pinned in Task 1 (`keepModifyStart`) and checked in Task 2.
3. **A modify for today:** starts that have already passed are not offered.
   Pinned in Task 1.
4. **No change at all** (same date, court, time, duration and add-ons): the
   summary still refuses, with `modify.sameSession` / `sameSessionAddOns`.
   Checked in Task 2.
5. **Lengthening the duration** so the current start no longer fits: the
   start is cleared, not sent. Pinned in Task 1.

---

### Task 1: Pure helpers for the Modify time step

**Files:**
- Modify: `app/(mini-app)/_lib/modify-booking.ts`
- Test: `app/(mini-app)/_lib/modify-booking.test.ts`

**Interfaces:**
- Consumes:
  - `freeStartMarks(courts, durationMinutes)` from `app/(mini-app)/book/multi-court.ts`
  - this file's `withOwnSlotsFree` and `startsTooSoon`.
- Produces:
  - `modifyFreeStarts(court: AvailableCourt | null, current: Pick<CurrentSession, "courtId" | "date" | "hours">, date: string, durationMinutes: number, today: string, nowMinutes: number): Set<string>`
    — `freeStartMarks(withOwnSlotsFree([court], current, date), durationMinutes)`
    minus every mark where `startsTooSoon(date, mark, today, nowMinutes)`.
    Returns an empty set when `court` is null.
  - `keepModifyStart(startTime: string | null, freeStarts: Set<string>): string | null`
    — returns `startTime` when it is in `freeStarts`, otherwise null.

- [ ] **Step 1: Write the failing tests** in `modify-booking.test.ts`, in a new
  `describe("modifyFreeStarts")`.
  - **Fixture:** court `c1` with half-hour cells from 15:00 to 21:30 (rate 6).
    `17:00`–`17:30` are `available: false` (the booking's own hours). Every
    other cell is available. `current = { courtId: "c1", date: "2026-12-10", hours: ["17:00","17:30"] }`.
  - `modifyFreeStarts(c1, current, "2026-12-10", 120, "2026-12-05", 0)` has
    `"17:00"`, because its own hours count as free (Review Focus 1).
  - The same call on a court `c2` whose `17:00`–`17:30` are taken by someone
    else (`courtId` ≠ `current.courtId`) has no `"17:00"`.
  - With `date === today` and `nowMinutes = 18 * 60`: has no `"17:30"` and has
    `"18:00"` (Review Focus 3).
  - `modifyFreeStarts(null, …)` gives an empty set.
  - In `describe("keepModifyStart")`:
    - `keepModifyStart("17:00", new Set(["17:00"]))` → `"17:00"`;
    - `keepModifyStart("20:30", new Set(["17:00"]))` → `null` (Review
      Focus 2 and 5);
    - `keepModifyStart(null, new Set())` → `null`.
- [ ] **Step 2: Run** `pnpm vitest run "app/(mini-app)/_lib/modify-booking.test.ts"`.
  Expected: FAIL, because `modifyFreeStarts` is not exported.
- [ ] **Step 3: Implement both helpers** in `modify-booking.ts`, with the
  signatures above.
- [ ] **Step 4: Run the same command.** Expected: PASS, and the existing tests
  still pass.
- [ ] **Step 5: Leave it uncommitted.**

### Task 2: Modify steps 1 and 2 in booking's order

**Files:**
- Modify: `app/(mini-app)/bookings/[id]/modify/modify-client.tsx` (the step
  type at about line 95, the selection logic at about 484–580, the step 1 and
  step 2 markup at about 800–1170)
- Reference only (copy the markup and classes, don't import component
  internals): `app/(mini-app)/book/book-client.tsx` step "court" (the duration
  card, about line 1515; the court grid, about 1567) and step "time" (the chip
  row and the time grid, about 1645).

**Interfaces:**
- Consumes `modifyFreeStarts` and `keepModifyStart` (Task 1),
  `lowestHourlyRate` and `courtSessionTotal` from `app/(mini-app)/book/multi-court.ts`,
  and `CourtTypeIcon` from `app/(mini-app)/_components/court-type-icon.tsx`.
- Produces: `type Step = "court" | "time" | "add-ons" | "summary"`. The
  `duration-courts` step is gone.

- [ ] **Step 1: Rework the selection logic.**
  - `selectedCourt` = the court in `courts` (after `withOwnSlotsFree`, filtered
    to the type) whose id is `selection.courtId`, or null. It no longer depends
    on the start time.
  - `availableMarks` = `modifyFreeStarts(selectedCourt, current, selection.date, duration, today, nowMinutes())`.
  - `startOk` = `startTime ∈ availableMarks`.
  - `canDecrease` / `canIncrease` use the min/max limits only.
  - Remove `eligibleCourts`, `courtFits`, `durationReferenceCourt` and
    `durationPrice`.
  - `pick()` passes the merged selection's `startTime` through
    `keepModifyStart` against the free starts recomputed for the new date,
    court and duration. Picking another date, court or duration keeps the start
    only if it is still free (Review Focus 2 and 5).
  - `body` and `sameSession` keep their current shape. They need
    `selectedCourt && startOk`.
- [ ] **Step 2: Step 1 markup (`step === "court"`).**
  - The step label is "STEP 1 OF {total}".
  - The locked court type chip and the date strip stay as today.
  - The duration card is copied from booking step 1, without the price line.
  - `book.court.durationHint` uses `lowestHourlyRate(courts)`.
  - The `book.court.chooseCourt`-style header uses the existing
    `book.duration.chooseCourt` key.
  - The 2-column court cards from booking, with a `RadioDot` (already
    imported) instead of a checkbox. The sub-line is `modify.currentCourt` for
    `current.courtId`, else `book.court.perHour` with `lowestHourlyRate([court])`.
  - Continue is disabled while `!selectedCourt` and goes to `"time"`.
- [ ] **Step 3: Step 2 markup (`step === "time"`).**
  - The heading is `book.time.heading`, with the context line date · duration
    · branch.
  - One chip with `CourtTypeIcon` and `selectedCourt.code`; tapping it goes to
    `"court"`.
  - The hour grid, the start-time row and `subOptions` work as today, built
    from `availableMarks`.
  - The line is `book.time.endsOne`, with the amount
    `courtSessionTotal(selectedCourt, startTime, duration)`.
  - `book.time.noneFreeOne` shows when `availableMarks` is empty.
  - The hint is `book.time.allCourtsHint`.
  - Continue is disabled while `!startOk`. It goes to `"add-ons"` when the
    branch has add-ons, else `"summary"`. The existing `sameSession` /
    `sameSessionAddOns` refusal stays where it is today (Review Focus 4).
- [ ] **Step 4: Navigation and errors.**
  - The back button goes summary → add-ons (if any) → time → court → leave.
  - Wherever the existing code handles a 409 from confirm or pay (the slot was
    taken), it now goes to `"time"`, sets the start to null and revalidates
    availability. Other errors stay as they are.
- [ ] **Step 5: Clean up.**
  - Remove the imports that are no longer used (`DurationPriceSkeleton` and
    any others).
  - Run `npx eslint "app/(mini-app)/bookings/[id]/modify/modify-client.tsx"`.
    Expected: no errors.
  - Run `pnpm exec tsc --noEmit`. Expected: only the pre-existing
    `.next/types/validator.ts` error.
  - Run `pnpm vitest run "app/(mini-app)"`. Expected: everything passes except
    the 2 pre-existing failures (`_i18n/labels.test.ts` and
    `_lib/booking-detail.test.ts`).
- [ ] **Step 6: Leave it uncommitted.** Report what was checked only by types
  and lint. The phone flow (change the date, time, court and duration; pay a
  higher difference; get a lower one back as credit; a 409) is for the user.
