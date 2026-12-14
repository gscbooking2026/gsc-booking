# Modify booking — same step order as booking (2026-12-05)

Short design (small change). Approved by the user on 2026-12-05.

## Why
Multi-court booking (2026-12-04) reordered the Mini App booking screens:
date, duration and courts first, then the time. Modify still uses the old
order: time first, then court. The customer meets two different flows for
the same choices.

## Approaches
- **A. Change just this court, with booking's step order (chosen).** Each
  court of a group is its own booking with its own Modify, as today. Only the
  screens are reordered. Small change; one booking stays one court.
- **B. Change the whole group together.** Rejected for now. Bookings paid fully
  by credit have no saved link to each other, so this would need a new
  "booked together" column, plus rules for adding or removing courts, splitting
  the difference and the 2-change limit across the group. Can come later if
  customers split groups by mistake.

## Goals
- Modify steps: ① date · duration · court (one) → ② time → ③ add-ons → ④ change
  summary. This matches booking.
- Everything opens prefilled with the current booking (date, duration, court,
  start time).

## Non-goals
- Changing the number of courts, or moving a group together.
- A note about the other courts of a group. Modify can't reliably find them,
  because credit-paid groups have no link.
- Any change to Modify's rules or money. These stay as they are: Mini App only,
  paid, at most 2 changes, closing 2 hours before the session, the same booking
  number, the difference paid by KHQR or credit or returned to credit, the add-on
  rules, and promo handling.

## Screens
**Step 1 · STEP 1 OF {total}** (the total is 4 with add-ons, 3 without; the
same as today):
- Court type: locked to the current type (as today).
- Pick a date: the 7-day strip (as today).
- Select duration: the same white card stepper as booking step 1 (grey `−`,
  blue `+`, large duration). It is limited only by min and max, and has no
  price line.
- Hint: "{rate} / hour per court. You pick the start time in the next step."
  (reuse the booking key).
- Choose a court: the same 2-column cards as booking, but **single select**
  (a radio dot instead of a checkbox). The current court shows "Your current
  court" (existing `modify.currentCourt`) under its name. Other courts show
  "{rate} / hour". The cards aren't greyed for availability.
- Continue: disabled until a court is picked.

**Step 2 · SELECT TIME** (the same layout as booking step 2):
- The context line: date · duration · branch. One court chip with the sport
  icon; tapping it goes back to step 1.
- The hour grid and the start-time row show only starts where the picked court
  is free for the whole session. **The booking's own current hours count as
  free**, using the same rule Modify uses today.
- The line: "Starts {start}, ends {end} · {amount}" (the booking key
  `book.time.endsOne`).
- Empty state: `book.time.noneFreeOne`.
- Continue goes to add-ons (if the branch has them) or the summary, as today.

**Steps 3 and 4:** unchanged.

## Behaviour notes
- Changing the date, duration or court keeps the start time only if it is
  still free (the same rule as booking's `keepStartIfFree`). Otherwise it is
  cleared.
- "That's your current booking" (`modify.sameSession` / `sameSessionAddOns`)
  stays: Continue to the summary is still refused when nothing changed.
- A 409 on Confirm or Pay goes back to step 2 and clears the time, like
  booking.

## Left to the builder
- How much of the booking wizard's step 1 and step 2 markup to share with
  Modify. Prefer reusing helpers from `app/(mini-app)/book/multi-court.ts`
  over copying logic. Copying the markup is acceptable if extracting it would
  mean restructuring `book-client.tsx`.
- Exact Khmer: reuse the existing keys; add no new copy unless a key is
  missing.

## Constraints
- Code is left uncommitted for review.
- Verify the real flow on a phone: modify a paid booking's date, time, court
  and duration; pay a higher difference; get a lower one back as credit.
