# Design System — Grand Sports Center

**Source of truth: the client's real brand assets** (`refferences/GSC/` — the actual logo, a night render of the real building facade, and real photos of the built courts). Two Figma folders (`DEFIT-DRAFT-COPY`, a fitness app; `Padel Pro`, a court-booking app) were explored as look-and-feel/structural references — neither is the client's own brand, but **Padel Pro's structural DNA (density, component patterns, bold display type) is the confirmed layout foundation**, rebuilt entirely with the client's real colors, logo, and photography. This is the result of 6 rounds of visual iteration (see the published comparison artifact and `~/.gstack/projects/gsc-brandstorms/designs/`) — this document reflects **Round 6, the locked final direction**.

**Fidelity note:** colors are visually approximated from photos/renders, not sampled pixel values — treat as a strong starting point, confirm exact hex against the logo's source file (likely an .ai/.psd the client has) before final polish.

## Brand Mood

Bold, confident, sport-forward, information-dense — a real, already-built venue with a defined identity, not a concept. The brand is carried by a geometric crown/monogram mark and a chunky blocky wordmark on a vivid blue-to-violet-to-purple gradient (seen on both the storefront's neon signage and the logo lockup card), paired with real photography of the actual indoor courts. Layout is dense and information-forward (Padel Pro's DNA) rather than airy/marketing-spacious — this is a booking tool people use quickly and often, not a brand showcase. The product should read as *this specific, real place run efficiently*, not a generic sports-app aesthetic.

## Color Palette

| Token | Approx. value | Source | Use |
|---|---|---|---|
| `brand-blue` | `#1E3FBF` | Top of logo/facade gradient | Primary actions (solid fill), active states, borders |
| `brand-violet` | `#6B4CE0` | Gradient midpoint | Gradient transitions |
| `brand-purple` | `#9B4FE0` | Bottom of logo/facade gradient | Gradient endpoint |
| `brand-gradient` | `linear-gradient(135deg, #1E3FBF 0%, #6B4CE0 60%, #9B4FE0 100%)` | Logo lockup card + real neon storefront | **Accent only** — gradient text on headlines/totals, the balance card, primary CTA, one admin stat number per screen. Never a full-screen background (see Application Rules). |
| `court-green` | `#2E6B4F` | Real photographed court surface | Success/confirmed status |
| `surface-light` | `#F5F6F8` | — | Page background |
| `surface-card` | `#FFFFFF` | — | Card/chip background |
| `border-default` | `#E4E1DA` | — | 1px borders on cards, chips, inputs — Padel Pro's bordered-not-shadowed component style |
| `text-primary` | `#16151F` | — | Body/heading text on light surfaces |
| `text-secondary` | `#6B685F` / `#8A8598` | — | Labels, timestamps, secondary metadata |
| `accent-positive` | `#2E6B4F` on `#E4F0E8` | — | Confirmed/success status pills |
| `accent-danger` | `#C0392B` on `#F6E2DF` | — | Destructive actions, booked/unavailable slots |

**Direction history:** Round 1-3 explored a light, card-heavy, photo-hero direction (DEFIT-inspired, then Padel-Pro-lime-accented). Round 4 rebuilt around the real logo with a photo-driven gradient-overlay hero. Round 5 pivoted to Padel Pro's dense dark-theme structure with client colors. **Round 6 (locked): Round 5's structure and typography, flipped to a light surface** — this is the current system. Superseded directions are preserved in the comparison artifact for reference only.

## Typography

- **Display/headline register:** **Archivo Black** — bold, blocky, all-caps, matches the confident/graphic energy of Padel Pro's reference and reads well against the real logo's chunky wordmark. Use for: screen headlines ("BOOK A COURT", "LIVE COURTS"), section titles, stat numbers, the customer-home greeting headline. Gradient text (`background-clip: text` with `brand-gradient`) on the key word/number per headline — this is the primary "one gradient moment" per screen, not a background block.
- **Body/UI register:** **Inter** — all functional UI (labels, buttons, table cells, form fields, body copy).
- **Editorial/promotional register (secondary, promo-only):** **Fraunces** Italic — reserved for News/Updates and promotional banner headlines only (matching the client's own promo material, "BRING 3 FRIENDS,"), never in transactional UI.
- The crown/monogram icon mark and "GRAND" logo lockup are custom vector art — always use the client's actual logo file, never redraw or approximate it with a font/icon.

### Bilingual English/Khmer typography

The client's own marketing material ships bilingual (English + Khmer), with English terms code-switched inline inside Khmer sentences — this is normal for Cambodia and the product must support it natively.

- **UI/body text (Khmer):** **Kantumruy Pro** — a modern Khmer+Latin unified sans (Cadson Demak) purpose-built so Khmer and Latin text share consistent weight, x-height, and rhythm at UI sizes. Primary bilingual body font, pairs directly with Inter.
- **Display/headline text (Khmer):** no confirmed pairing yet for Archivo Black specifically (Archivo Black has no Khmer glyphs, and most Khmer display faces don't match its blocky-sans character) — treat Khmer headline treatment as an open question (see below) rather than defaulting to Moul without checking it actually pairs visually.
- **Never** rely on a Latin-only font stack (Inter, system-ui) for Khmer text — every font-family declaration touching user-facing text needs an explicit Khmer-capable fallback.
- **Numbers/stats:** Archivo Black, large scale — the visual hero of stat cards and credit balance displays, gradient-text treatment for the one "hero number" per screen.

## Real Photography

Use the client's actual venue photos (`refferences/GSC/`) — real blue/green indoor courts, industrial warehouse structure. **Round 6 usage (revised from Round 4):** photography now appears in smaller, contextual placements (booking-history thumbnails, court-card images) rather than as a full-bleed hero background — Padel Pro's structure doesn't use a photo hero, and Round 6 followed that. Do not source generic stock sport photography when real photos exist.

## Application Rules

**Classification: APP UI.** The Mini App and admin dashboard are operational products (booking, credit management, maintenance) — dense and information-forward, not marketing surfaces.

- **Cards are not the default for admin management.** Cards are for the customer-home anchor (credit balance) and dashboard summary metrics. Every admin CRUD/management screen (bookings, credits, courts, maintenance windows) uses a **dense table + right-side editor drawer** instead — see the Live Courts mockup for the card-grid exception (a card genuinely is the interaction there, one card per court). Never open a modal on top of another modal.
- **One gradient moment per screen, as an accent, never a background block.** Gradient shows up as: gradient text on the key headline word or hero number, the credit-balance card fill, the primary CTA fill, one admin stat number per screen. Never a full-bleed hero background (that was Round 4's approach, superseded).
- **Bordered, not shadowed.** Padel Pro's component style: `1px solid border-default`, not soft box-shadows. Applied throughout Round 6 — chips, cards, buttons all use border-based definition.
- **Utility language, not database language.** Labels describe the outcome/action a staff member takes — e.g. "Keep existing bookings," never `existing_bookings_policy`.

## Layout & Components

- **Bottom navigation:** 3 items — Home / **Book** (elevated, dominant, primary-action treatment) / My Bookings.
- **Header pattern:** flat page background (no hero band/photo), brand logo badge + icon buttons at top, Archivo Black headline with gradient-text accent word directly below — confirmed in Round 6 across Home and Book-a-Court.
- **Booking flow density (from Padel Pro):** court-type segmented chips, horizontal date strip with a bold active state, horizontal time-slot pill row, and an **order-summary panel** (line items + gradient-text total) directly above the CTA — this whole pattern is the confirmed booking-screen structure.
- **Cards:**
  - *Brand card* — the credit-balance card, solid `brand-gradient` fill, white text, Archivo Black number.
  - *Light content cards/chips* — white background, `border-default` border, for quick-book options, booking history rows, court-selection cards, admin Live Courts grid.
  - *Admin management* — dense tables + editor drawers (see Application Rules).
- **Buttons:** full-width rounded pill. CTA (primary submit actions) uses `brand-gradient` fill — this is one of the confirmed "one gradient moment" slots. Secondary actions use solid `brand-blue` or bordered-white.
- **Status pills:** rounded, tinted-background + matching text color (e.g. `accent-positive` bg/text for Confirmed) — not solid-fill badges.

## Iconography

Simple, clean-stroke icon style, single-color, matching the confident weight of Archivo Black — not thin/delicate.

## Motion

Snappy (150-200ms) transitions on tab switches and booking-flow steps, no lingering skeleton-loader states.

## Open Questions (design)

- Exact hex values for the brand gradient — approximated from photos here; confirm against the client's logo source file if pixel-perfect accuracy matters before launch.
- Khmer display/headline typeface — Archivo Black has no Khmer glyphs; need a Khmer display face that pairs visually (bold, blocky) rather than defaulting to an unconfirmed choice. Worth a quick pairing test before build.
- Whether the Fraunces editorial-serif register should extend beyond News/promo moments into any other customer-facing UI, or stay strictly promotional — client input needed.
- Additional venue photography beyond the single available court photo (tracked in `TODOS.md`).
- Telegram dark-theme adaptation (tracked in `TODOS.md`) — Round 6 only specifies a light theme; dark-theme token variants are a separate, deferred decision.
