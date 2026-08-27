# TODOS

## Booking System — Payments & Concurrency

### ABA PayWay webhook signature verification

**What:** Verify ABA PayWay's signature/hash on every incoming webhook against the shared merchant secret before processing it; reject anything that doesn't match.

**Why:** An unauthenticated webhook endpoint that writes to `payments`/`credit_ledger` is a real attack surface — anyone who discovers the URL could forge a "payment confirmed" call and get free credit. Standard requirement for any payment webhook, not an extra.

**Context:** Surfaced in `/plan-eng-review`'s test review pass on the booking system design doc (`~/.gstack/projects/gsc-brandstorms/k-unknown-design-20260819-115947.md`). Deferred at review time because ABA's merchant credentials/API docs weren't in hand yet (see the design doc's Dependencies section). Implement as soon as ABA sandbox credentials arrive — this should land before the webhook handler goes anywhere near production traffic, not after.

**Effort:** S
**Priority:** P0
**Depends on:** ABA PayWay merchant sandbox credentials (see design doc's "The Assignment")

### ABA PayWay webhook idempotency

**What:** Add a unique constraint on `payments.aba_transaction_ref`; catch the constraint violation in the webhook handler and return 200 OK without reprocessing.

**Why:** ABA may retry a webhook delivery (network timeout, their side doesn't see our 200 OK in time) and send the same payment notification twice. Without dedup, this can double-credit a customer's ledger or double-process a booking payment — a money-correctness bug, not cosmetic.

**Context:** Surfaced in `/plan-eng-review`'s architecture review. One migration line (the unique constraint) plus a catch block in the webhook handler. Should land alongside the signature-verification TODO above since both touch the same handler.

**Effort:** S
**Priority:** P1
**Depends on:** ABA PayWay merchant sandbox credentials

### Booking conflict UX (map DB exclusion-constraint error to a friendly message)

**What:** Catch Postgres error code `23P01` (exclusion_violation) in the booking-creation handler and return a clear "that slot was just taken, pick another" message instead of letting a raw DB error surface.

**Why:** The exclusion constraint is the double-booking guarantee, but a raw 500 is a confusing failure for a common-path error — two customers racing for the same popular slot isn't rare, it's expected under real usage.

**Context:** Surfaced in `/plan-eng-review`'s code quality review. One catch block with a Postgres error-code check, once the booking-creation endpoint exists.

**Effort:** S
**Priority:** P1
**Depends on:** Booking-creation endpoint (Week 1-4 core build)

## Design System — Visual Polish

### Telegram dark-theme adaptation

**What:** Decide whether the Mini App respects Telegram's host dark-theme setting (and design the dark token variants if so), or deliberately forces light theme regardless of the user's Telegram setting.

**Why:** Telegram Mini Apps commonly need to adapt to the host app's theme — a Mini App that ignores it can look visually broken or jarring against a dark Telegram UI. `DESIGN.md` currently only specifies a light-theme palette.

**Pros:** Consistent, native-feeling experience for users on dark-theme Telegram; avoids a visible "wrong app" moment.
**Cons:** Real design + implementation work — needs a full dark token set (backgrounds, text, card surfaces) designed and tested against the brand gradient/photo-hero treatment, which was tuned for light backgrounds.

**Context:** Surfaced in `/plan-design-review`'s design review. Not addressed in this session's 4 rounds of mockup iteration — all mockups assume light theme. Needs a decision before Mini App frontend work starts, since retrofitting dark-theme support after the fact touches every screen.

**Effort:** M
**Priority:** P2
**Depends on:** None — can be decided any time before frontend build starts

### Additional venue photography

**What:** Get more photos of the Grand Sports Center venue (badminton courts, exterior, lounge/amenity areas) beyond the single pickleball-court interior photo currently available.

**Why:** Every hero moment in the current mockups (Home, Book a Court) reuses the same one photo. Once more screens go live with photo-driven heroes (per `DESIGN.md`'s confirmed pattern), reusing a single image everywhere will feel repetitive and undercut the "real, specific venue" brand goal the photo-driven direction was chosen for.

**Pros:** Each screen/context gets a distinct, relevant image (badminton booking screen shows badminton courts, etc.); reinforces that this is a real, built venue.
**Cons:** Depends on the client actually shooting/providing new photos — external dependency, not something buildable in-house.

**Context:** Surfaced in `/plan-design-review`'s design review, also listed in the design doc's Unresolved Design Decisions. Client has provided 6 photos total (`refferences/GSC/`); only one is a clean interior court shot suitable for hero use.

**Effort:** N/A (external — client-provided asset, not build work)
**Priority:** P2
**Depends on:** Client providing additional photos
