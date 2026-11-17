# The Grand Sports Center — Design & Architecture Handoff

Everything needed to start implementation in one folder: locked architecture,
locked design tokens, and 16 screen mockups covering the full customer and
admin journeys.

**Start here → open [`full-ui-flow-preview.html`](full-ui-flow-preview.html) in a browser.**
It's a single self-contained file with every screen laid out in flow order.

## Status — read before building

This is a design deliverable, not a finished visual spec. Two screens
(**Customer Home**, **Admin Login**) carry the final direction: real venue
photography, the brand's actual athletic display type, and the gradient
restricted to one moment per screen. The other 14 are marked **Round 6** in
the preview — structurally and functionally correct (layout, data, component
states, interaction patterns) but still using an earlier flat-color treatment
that was reviewed and flagged as generic/not premium. Before shipping,
someone needs to extend the Premium Pass treatment (see `DESIGN.md` →
"Round 7") to the remaining 14 screens, using Customer Home and Admin Login
as the reference. Don't build against the Round 6 screens' visual style —
only their layout and behavior.

## Folder contents

```
grand-sport-centers-nextjs/
├── README.md                    — this file
├── ARCHITECTURE.md              — locked system design: data model, API surface,
│                                   state machines, task list (T1–T14, D1–D6)
├── DESIGN.md                    — locked design system: tokens, typography,
│                                   component rules, open questions
├── TODOS.md                     — known follow-ups (ABA webhook security,
│                                   idempotency, dark theme, etc.)
├── full-ui-flow-preview.html    — all 16 screens in one file, open directly
└── screens/                     — every mockup as standalone HTML + PNG
    ├── gsc-system.css           — shared design tokens/components (all HTML
    │                               files in this folder link to it — keep
    │                               them in the same directory to render)
    ├── logo-mark.png, photo-*.jpg  — real brand assets used in the mockups
    ├── GSC Mini App - Booking Flow.html     — ALL 7 customer screens in one
    │     prototype: 01 Home → 02 Book a Court → 03 Duration & Courts →
    │     04 Payment Method → 05 Processing → 06 Booked → 07 My Bookings.
    │     (There are no per-screen customer-*.html files; this one file is
    │     the customer mockup. 05 Processing is documented in DESIGN.md but
    │     is NOT built from this mockup — it is ABA's own web checkout in a
    │     bare full-page iframe. See "Processing" in DESIGN.md.)
    ├── Final - GSC Mini App - Full Flow-selection (6).png  — flow diagram
    ├── admin-01-login.html/png              (Premium Pass)
    ├── admin-02-live-courts.html/png
    ├── admin-03-bookings.html/png
    ├── admin-04-walkin-booking-drawer.html/png
    ├── admin-05-customers.html/png
    ├── admin-06-customer-ledger-drawer.html/png
    ├── admin-07-maintenance-modal.html/png
    ├── admin-08-coupons.html/png
    └── admin-09-coupon-drawer.html/png
```

Each `screens/*.html` file is a real, inspectable webpage — open it directly,
or view source to lift markup/CSS while building the actual Next.js/Vite
components. They are mockups, not production code (inline demo data, no
interactivity), but the class names in `gsc-system.css` map directly to the
component rules documented in `DESIGN.md`.

## Read in this order

1. **`ARCHITECTURE.md`** — the locked system design. Confirms the stack
   (Next.js App Router + Supabase-as-Postgres-host, no RLS; Prisma; shadcn/ui
   - Tailwind for admin; Tailwind for the Telegram Mini App), the monorepo
     layout (`apps/mini-app`, `apps/web`, shared `lib/core/` business logic),
     the full data model, booking state machine, payment/webhook flow, and the
     **Implementation Tasks** list (T1–T14) — start there for what to build
     first. T1 (verify ABA webhook signatures) and T5 (atomic credit ledger
     updates) are P0/P1 and security/correctness-critical — don't defer them.
2. **`DESIGN.md`** — the locked design system: color tokens, type pairing
   (Anton for hero moments, Inter for UI text, Kantumruy Pro for Khmer,
   Fraunces italic reserved for promotional copy only), component rules, and
   the **Open Questions** section. The Khmer display face is resolved: Khmer
   headings use Kantumruy Pro 700, slanted like the English ones. The Mini App
   supports English and Khmer; see `KNOWLEDGE.md` §4.5.
3. **`full-ui-flow-preview.html`** — see the whole flow at once.
4. **`screens/`** — drill into any individual screen's markup.
5. **`TODOS.md`** — known gaps to track as backlog items, not blockers.

## Reusable pattern worth knowing before you start

`admin-08-coupons` + `admin-09-coupon-drawer` are the reference
implementation for every simple admin entity — Court Types, Courts,
Trainers, Branches, Credit Packages, Credit Adjustment Types, Users &
Roles, News. Same shell every time: dense table with a toolbar (search,
filter chips, primary action) on the left, right-side drawer for
create/edit. Only the fields inside the drawer change per entity — build
the shell once, reuse it nine more times.

`admin-07-maintenance-modal` documents the "consequence-led" confirmation
pattern for any destructive/high-impact admin action: show the count of
affected records _before_ the policy choice, and require an explicit,
visually distinct confirmation for the irreversible option.

## What's NOT in this folder

- The client's raw brand assets (full-resolution logo, photos, promo
  artwork) — still at `../refferences/GSC/` in the project root.
- The original proposal, feature spec, and the client's live-prototype
  screenshots that were treated as UX ground truth — `../refferences/`.
- Figma exports that were explored early on but superseded by the real
  brand assets — `../figma/` (kept for history, not a current reference).
