# Design System — Grand Sports Center

**Source of truth: the client's real brand assets** (`refferences/GSC/` — the actual logo, a night render of the real building facade, and real photos of the built courts). Two Figma folders (`DEFIT-DRAFT-COPY`, a fitness app; `Padel Pro`, a court-booking app) were explored as look-and-feel/structural references — neither is the client's own brand, but **Padel Pro's structural DNA (density, component patterns, bold display type) is the confirmed layout foundation**, rebuilt entirely with the client's real colors, logo, and photography. This is the result of 7 rounds of visual iteration (see the published comparison artifact and `~/.gstack/projects/gsc-brandstorms/designs/`) — this document reflects **Round 7, the locked final direction**.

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
| `surface-light` | `#F1EFEA` | — | Page background |
| `surface-card` | `#FFFFFF` | — | Card/chip background |
| `border-default` | `#E1DDD3` | — | 1px borders on cards, chips, inputs — Padel Pro's bordered component style |
| `text-primary` | `#16151F` | — | Body/heading text on light surfaces |
| `text-secondary` | `#6B685F` | — | Labels, timestamps, secondary metadata |
| `text-tertiary` | `#8A8598` | — | De-emphasized metadata (nav icon labels, table headers, card eyebrows) — lighter than `text-secondary` |
| `accent-positive` | `#2E6B4F` on `#E4F0E8` | — | Confirmed/success status pills |
| `accent-pending` | `#B5731B` on `#FCEFD8` | — | Pending/awaiting-confirmation status pills (e.g. unconfirmed KHQR bookings) |
| `accent-danger` | `#C0392B` on `#F6E2DF` | — | Destructive actions, booked/unavailable slots |
| `card-shadow` | `0 1px 2px rgba(22,21,31,.04), 0 8px 24px -12px rgba(22,21,31,.12)` | — | Default elevation on cards, chips, the circular back button |
| `card-shadow-lg` | `0 4px 8px rgba(22,21,31,.04), 0 24px 48px -16px rgba(30,63,191,.18)` | — | Elevated/hero elements — the bottom-nav FAB, primary CTA |

**Direction history:** Round 1-3 explored a light, card-heavy, photo-hero direction (DEFIT-inspired, then Padel-Pro-lime-accented). Round 4 rebuilt around the real logo with a photo-driven gradient-overlay hero. Round 5 pivoted to Padel Pro's dense dark-theme structure with client colors. Round 6: Round 5's structure and typography, flipped to a light surface. **Round 7 (locked, premium pass): Round 6 refined with a warmer neutral palette, a two-tier border+shadow elevation system (replacing borders-only), and the Anton display face** — this is the current system, implemented in `docs/screens/gsc-system.css` and carried through both the admin mockups and the customer Mini App prototype. Superseded directions are preserved in the comparison artifact for reference only.

## Typography

- **Display/headline register:** **Anton** — bold, condensed, all-caps, matches the confident/graphic energy of Padel Pro's reference and reads well against the real logo's chunky wordmark. Applied with a `skewX(-4deg)` transform (`skewX(-3deg)` on smaller titles) for the wordmark's forward lean — the `.display-athletic` class in `gsc-system.css`. Use for: screen headlines ("BOOK A COURT", "LIVE COURTS"), section titles, stat numbers, the customer-home greeting headline. Reserve for true hero moments only — never for labels, nav, or body headings. Gradient text (`background-clip: text` with `brand-gradient`) on the key word/number per headline — this is the primary "one gradient moment" per screen, not a background block.
- **Body/UI register:** **Inter** — all functional UI (labels, buttons, table cells, form fields, body copy).
- **Editorial/promotional register (secondary, promo-only):** **Fraunces** Italic — reserved for News/Updates and promotional banner headlines only (matching the client's own promo material, "BRING 3 FRIENDS,"), never in transactional UI.
- The crown/monogram icon mark and "GRAND" logo lockup are custom vector art — always use the client's actual logo file, never redraw or approximate it with a font/icon.

### Bilingual English/Khmer typography

The client's own marketing material ships bilingual (English + Khmer), with English terms code-switched inline inside Khmer sentences — this is normal for Cambodia and the product must support it natively.

- **UI/body text (Khmer):** **Kantumruy Pro** — a modern Khmer+Latin unified sans (Cadson Demak) purpose-built so Khmer and Latin text share consistent weight, x-height, and rhythm at UI sizes. Primary bilingual body font, pairs directly with Inter.
- **Display/headline text (Khmer):** no confirmed pairing yet for Anton specifically (Anton has no Khmer glyphs, and most Khmer display faces don't match its condensed-blocky character) — treat Khmer headline treatment as an open question (see below) rather than defaulting to Moul without checking it actually pairs visually.
- **Never** rely on a Latin-only font stack (Inter, system-ui) for Khmer text — every font-family declaration touching user-facing text needs an explicit Khmer-capable fallback.
- **Numbers/stats:** Anton, large scale — the visual hero of stat cards and credit balance displays, gradient-text treatment for the one "hero number" per screen.

## Real Photography

Use the client's actual venue photos (`refferences/GSC/`) — real blue/green indoor courts, industrial warehouse structure. **Current usage (revised from Round 4):** photography now appears in smaller, contextual placements (booking-history thumbnails, court-card images) rather than as a full-bleed hero background — Padel Pro's structure doesn't use a photo hero, and later rounds followed that. Do not source generic stock sport photography when real photos exist.

## Application Rules

**Classification: APP UI.** The Mini App and admin dashboard are operational products (booking, credit management, maintenance) — dense and information-forward, not marketing surfaces.

- **Cards are not the default for admin management.** Cards are for the customer-home anchor (credit balance) and dashboard summary metrics. Every admin CRUD/management screen (bookings, credits, courts, maintenance windows) uses a **dense table + right-side editor drawer** instead — see the Live Courts mockup for the card-grid exception (a card genuinely is the interaction there, one card per court). Never open a modal on top of another modal.
- **One gradient moment per screen, as an accent, never a background block.** Gradient shows up as: gradient text on the key headline word or hero number, the credit-balance card fill, the primary CTA fill, one admin stat number per screen. Never a full-bleed hero background (that was Round 4's approach, superseded).
- **Bordered, with a soft shadow.** Padel Pro's component style (`1px solid border-default`) refined in Round 7 with a subtle two-tier shadow rather than borders alone: `card-shadow` on standard cards, chips, and the circular back button; `card-shadow-lg` reserved for elevated/hero elements — the bottom-nav FAB and the primary CTA. Shadows stay soft and low-contrast; they reinforce the border, they don't replace it.
- **Utility language, not database language.** Labels describe the outcome/action a staff member takes — e.g. "Keep existing bookings," never `existing_bookings_policy`.

## Layout & Components

- **Bottom navigation:** 3 items — Home / **Book** (elevated, dominant, primary-action treatment) / My Bookings.
- **Header pattern:** flat page background (no hero band/photo), brand logo badge + icon buttons at top, Anton headline with gradient-text accent word directly below — confirmed across Home and Book-a-Court.
- **Booking flow density (from Padel Pro):** court-type segmented chips, horizontal date strip with a bold active state, horizontal time-slot pill row, and an **order-summary panel** (line items + gradient-text total) directly above the CTA — this whole pattern is the confirmed booking-screen structure.
- **Cards:**
  - *Brand card* — the credit-balance card (anchors My Bookings, not Home — see Customer Design System below), solid `brand-gradient` fill, white text, Anton number.
  - *Light content cards/chips* — white background, `border-default` border, for quick-book options, booking history rows, court-selection cards, admin Live Courts grid.
  - *Admin management* — dense tables + editor drawers (see Application Rules).
- **Buttons:** full-width rounded pill. CTA (primary submit actions) uses `brand-gradient` fill — this is one of the confirmed "one gradient moment" slots. Secondary actions use solid `brand-blue` or bordered-white.
- **Status pills:** rounded, tinted-background + matching text color (e.g. `accent-positive` bg/text for Confirmed) — not solid-fill badges.

## Customer Design System (Telegram Mini App)

Source: `docs/screens/GSC Mini App - Booking Flow.html` (live prototype, 7 screens: Home → Book a Court → Duration & Courts → Payment Method → Processing → Booked → My Bookings) and its companion flow diagram PNG. Shares every token above and the shell classes in `gsc-system.css` (`.m-*`) — this section documents the customer-specific screen and component patterns those tokens assemble into.

### Shell chrome

- **Topbar:** profile avatar (top-left), language toggle + flag and a profile icon (top-right) — no page title here, the screen headline carries that below.
- **Back button:** `.m-back` — 34px circle, `surface-card` fill, `border-default` border, `card-shadow`, centered stroke-icon chevron.
- **Step context:** multi-step flows (Duration & Courts, Payment Method) show a small uppercase `STEP N OF 3` label above the headline instead of a progress bar.
- **Screen headline:** `.m-headline` — Anton, `skewX(-3deg)`, gradient text on the key word (e.g. BOOK A **COURT**, DURATION & **COURTS**, PAYMENT **METHOD**, YOU'RE **BOOKED!**) — one per screen, consistent with the one-gradient-moment rule.
- **Bottom nav:** `.m-bottomnav` — Home / **Book** (`.m-fab`, circular, `brand-gradient` fill, `card-shadow-lg`, floats above the bar) / My Bookings, per Layout & Components above.

### Home

- Branch hero photo card (real venue photography) with branch name + open-hours line overlaid.
- "Welcome back" greeting card with the customer's name.
- Sport quick-picks: two photo cards side by side (Badminton / Pickleball), each showing court count.
- Full-width gradient `.cta` "BOOK NOW" with a trailing arrow icon.
- "Your Upcoming" section: header + "See all" link, one booking preview row below.

### Booking flow (3 steps, shared order-summary pattern)

1. **Book a Court** — court-type segmented `chip-row` (Badminton/Pickleball, icon + label, `.chip.active` on selection), horizontal date strip (7 days, day abbreviation over date number, bold filled active state), branch `chip` (pin icon), time-slot grid (3-up, unavailable slots rendered muted/disabled, not hidden), a two-option start-time toggle when a slot spans a half hour. Ends on a full-width `.cta` "CONTINUE".
2. **Duration & Courts** — duration `chip-row` priced per option (30m/1h/1h30m/2h/2h30m), a hint line stating the resulting end time, then a **multi-select court list**: each row is a bordered card (court name, one-line descriptor like "Nearest to the entrance", price, radio control), `.d-radio-option.selected`-style highlight (blue border + tint) on chosen courts, with a running "Court N" count in the section header. Ends on `.cta` "CONTINUE TO PAYMENT".
3. **Payment Method** — no payment-method choice: credits always apply first, and ABA/bank covers only what they can't, so there's nothing to pick between and nothing to render as radio cards. A promo-code input + inline APPLY button, then the confirmed `summary-card` pattern (`.summary-row` line items — court fee, promo discount when a code is applied, "Credits applied" with its live "$X.XX left after" helper text when any credit is used, "Pay with ABA" when a bank remainder is owed — `.summary-row.total` gradient-adjacent bold total). Ends on `.cta` "CONFIRM BOOKING".

Every step keeps the order-summary/running-total visible or one tap away — nothing about price is revealed only at the end.

### Processing (KHQR only)

**A bare full-page state that we do not design.** On the ABA path this screen
is ABA's own web checkout, embedded as a chrome-less full-page iframe of the
`checkoutUrl` the purchase response returns — no header, no back control, no
KHQR of ours, no spinner, no hand-off button. ABA's page owns the QR, the
hand-off into the ABA app, and its own expiry copy.

This is a deliberate reversal of the earlier design, and the reason is that
none of it could be reproduced out here: PayWay's `checkout_qr_url` is a
`text/html` page rather than an image (so it can never be an `<img>` source),
and its `abapay_deeplink` is a custom scheme (`abamobilebank://`) that
Telegram's WebView drops however it is presented — scripted navigation,
`window.open`, and a tapped anchor were each tried on-device and none launched
the app. Embedding is verified, not assumed: ABA's checkout responds with no
`X-Frame-Options` and no `frame-ancestors` in its CSP.

**Why an iframe, when PayWay's docs describe redirect or popup
(`view_type`) and never embedding.** A top-level navigation was built and then
reverted: embedding is what keeps the Mini App loaded, so the status poll runs
behind the frame and the screen resolves itself to Booked with no return trip
to survive and no state to rebuild.

**The one control we do render over the frame: "Open ABA app to pay."** iOS
raises its "…wants to open…" prompt only for a custom scheme reached from the
*top* document of an ordinary browser, so neither the Mini App nor ABA's page
inside this iframe can fire `abamobilebank://` — verified on-device three ways
(scripted navigation, `window.open`, a tapped anchor) and confirmed from the
other side, since the same URL pasted into Safari prompts immediately.

The button therefore opens `/pay/open?tranId=…` — an https page of ours —
through Telegram's `openLink`, which lands it in a real browser; that page
fires the scheme from there. It is a plain accelerator for a customer paying
on the phone they are booking from, who cannot scan their own screen: the QR
behind it stays the path that always works, and the button sits over the frame
rather than replacing any of it.

`/pay/open` is unauthenticated by necessity — the browser it opens in carries
no Telegram init data — so the `tran_id` is the capability, and the redirect
target is read from `payments.aba_deeplink` rather than from the caller. It
refuses anything that is not an `abamobilebank://` URL, and refuses a payment
that is no longer `pending`.

`continue_success_url` and `cancel_url` still point at `/book?tranId=…` rather
than the app root, so any path that does leave the Mini App lands on the one
screen that asks `GET /api/customer/payments/open` for an unfinished payment
and offers to resume it.

**The spinner treatment below survives only for the two cases that have no
checkout page to embed:** a credits payment (synchronous, ~2-3s) and a payment
resumed from the server after a remount, whose `checkoutUrl` was lost with the
component state. Both show a centered circular spinner, an Anton headline with
gradient on the key word ("CONFIRMING YOUR **PAYMENT**"), one line of
reassurance copy, a small monospace-style payment reference, and a back
control that leaves without cancelling the payment. No skeleton loaders —
this is the one screen allowed to just show a spinner.

### Booked (receipt)

Gradient-filled circular checkmark icon, Anton "YOU'RE **BOOKED!**" headline, one line of confirmation copy (mentions the Telegram receipt). Receipt card below is a plain label/value list (Booking ID, Branch, Court, Date & Time, Duration, Paid) — no table, no shadow beyond the card default. Two exit CTAs side by side: `.cta.secondary` "VIEW BOOKING" and `.cta` "BOOK ANOTHER".

### My Bookings

- **Brand card** at the top: `brand-gradient` fill, "CREDIT BALANCE" label, Anton `$` number, a bordered-white "TOP UP" button inset top-right — the credit-balance card referenced in Layout & Components.
- **Tabs:** Upcoming / Past, bold active-underline style (not chip-pills — tabs are a distinct pattern from the booking-flow chips).
- **Booking rows:** bordered card per booking, `status-pill` top-right (`confirmed` / `pending` — see `accent-pending` token), date/time/duration subtext. Editable bookings show `MODIFY (N LEFT)` (secondary) / `CANCEL` (danger-toned) actions; bookings inside the modify/cancel lockout window show a single explanatory line ("Starts in less than 2h — modify/cancel locked") instead of the action row — never a disabled-looking button pair.

## Iconography

Simple, clean-stroke icon style, single-color, matching the confident weight of Anton — not thin/delicate.

## Motion

Snappy (150-200ms) transitions on tab switches and booking-flow steps, no lingering skeleton-loader states.

## Open Questions (design)

- ~~Exact hex values for the brand gradient~~ — resolved for the neutral/surface/status tokens (now sourced directly from `docs/screens/gsc-system.css`, the shared CSS behind both the admin and customer mockups). The three `brand-*` gradient stops themselves are still visually approximated from photos/renders, not sampled — confirm against the client's logo source file if pixel-perfect accuracy matters before launch.
- Khmer display/headline typeface — Anton has no Khmer glyphs; need a Khmer display face that pairs visually (bold, blocky/condensed) rather than defaulting to an unconfirmed choice. Worth a quick pairing test before build.
- Whether the Fraunces editorial-serif register should extend beyond News/promo moments into any other customer-facing UI, or stay strictly promotional — client input needed.
- Additional venue photography beyond the single available court photo (tracked in `TODOS.md`).
- Telegram dark-theme adaptation (tracked in `TODOS.md`) — this document only specifies a light theme; dark-theme token variants are a separate, deferred decision.
