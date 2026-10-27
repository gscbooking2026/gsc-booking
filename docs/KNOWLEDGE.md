# Project Knowledge Base — The Grand Sports Center

A single consolidated reference for everything known about this project: what it
is, what is actually built, the conventions the code follows, the business rules
it encodes, and where the as-built system diverges from the original design docs.

Written 2026-08-31 against branch `feature/enhance-customer-form`.

**Relationship to the other docs in this folder** — this file is the *as-built*
picture and the index over the rest. The others are the source material:

| Doc | What it is | Trust it for |
|---|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Pre-build design doc (review-hardened) | Intent, business rules, task list T1–T14, declined scope |
| [`DESIGN.md`](DESIGN.md) | Locked design system | Tokens, typography, motion, component rules |
| [`README.md`](README.md) | Design & mockup handoff | Which mockups are final vs. Round 6 |
| [`RUNNING.md`](RUNNING.md) | Setup runbook | Install → env → migrate → seed → dev |
| [`TODOS.md`](TODOS.md) | Deferred follow-ups | Payment/webhook security, dark theme, photography |
| `full-ui-flow-preview.html`, `screens/` | 16 mockups (HTML + PNG) | Layout and behavior |

⚠️ `ARCHITECTURE.md` describes the system as planned. Several planned decisions
were changed during the build — see [Divergences](#divergences-design-doc-vs-as-built)
before treating it as a spec.

---

## 1. What this project is

A booking system for The Grand Sports Center — a Cambodian sports venue with
courts, trainers, and prepaid customer credits.

**One Next.js app, one deploy**, serving two surfaces:

- **Staff admin dashboard** at `/admin/*` — built, and substantially complete.
- **Customer-facing booking flow** at the root paths — **not built**.
  `app/page.tsx` is a placeholder "coming soon" page with a link to the staff portal.

Commercial context, per `ARCHITECTURE.md`: a ~$2,500 / 6-week build with a
1-month warranty window. The feasibility section names the cut-line if the
schedule slips — reports may ship as plain tables/CSV instead of polished chart
UI, and admin niceties can slide into the warranty period, but core booking +
payment + credit ledger cannot.

## 2. Stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | Next.js **16.3.2**, App Router | See `AGENTS.md` — this Next.js version has breaking changes vs. training data; read `node_modules/next/dist/docs/` before writing framework code |
| React | 19.2.8 | |
| DB | Postgres on Supabase, via **Prisma 6** | No RLS, no `supabase-js` for data access |
| Auth | Supabase Auth (email + password) | Staff only, scoped to `/admin/*` |
| UI | shadcn/ui + Tailwind CSS v4 + `@base-ui/react` | `components/ui/*` |
| Validation | **Zod 4** | Schemas live beside the logic in `lib/core/*` |
| Client data | **SWR** + `lib/fetcher.ts` | |
| Utilities | `lodash-es`, `date-fns` | lodash is used idiomatically throughout `lib/core` |
| Toasts | `sonner` | |
| Package manager | **pnpm 11.23.0** (pinned via `packageManager`) | |
| Runtime | Node 22+ | |

**The API is the auth boundary.** Supabase RLS is deliberately not used; every
data access goes through Route Handlers that check permissions in app code.
This is a revision of the original plan (which considered RLS) and is stated
explicitly in `README.md` and `ARCHITECTURE.md` → "Admin Auth (revised)".

## 3. Repository map

```
app/
  page.tsx                    placeholder customer home (booking flow not built)
  layout.tsx, globals.css
  admin/
    login/                    the only public /admin route
    page.tsx
    (dashboard)/              authenticated shell — layout.tsx, nav.tsx, loading.tsx
      _components/            shared dashboard widgets (see §7)
      live-courts/            polling availability board
      bookings/               list + detail dialog
      customers/              list + credit ledger dialog
      coupons/
      profile/
      reports/                4 report pages (see §6)
      settings/               branches, courts, court-types, sports, trainers,
                              credit-packages, credit-adjustment-types,
                              maintenance, news, users (+ roles)
  api/admin/…                 Route Handlers, one folder per resource
lib/
  core/                       all business logic — one module per domain entity
  auth/admin-auth.ts          session resolution + permission guards
  supabase/                   server / client / middleware / admin clients
  prisma.ts                   singleton + BigInt JSON patch
  time.ts format.ts csv.ts params.ts fetcher.ts utils.ts walkin.ts
prisma/
  schema.prisma               ~25 models
  migrations/                 18 migrations, init 2026-08-24
  seed.ts                     base seed (required)
  seed-sample.ts              realistic sample data (optional, idempotent)
  reset-sample.ts             wipes only sample data
components/ui/                shadcn components
proxy.ts                      request gate for /admin/* and /api/admin/*
docs/                         this folder
```

## 4. Architecture and conventions

These are the patterns the codebase actually follows. Match them.

### 4.1 The three layers

1. **`proxy.ts`** — gates `/admin/*` and `/api/admin/*` behind a Supabase
   session. `/admin/login` is the sole exemption. Unauthenticated API calls get
   `401 JSON`; unauthenticated page loads get a redirect to
   `/admin/login?next=<path>`. Everything outside those two prefixes returns
   `NextResponse.next()` without ever touching Supabase Auth.
2. **Route Handlers** (`app/api/admin/**/route.ts`) — thin. Permission check,
   Zod parse, call into `lib/core`, map known errors to status codes.
3. **`lib/core/*`** — all business logic and all Prisma access. Modules export
   their Zod input schema, the inferred input type, and CRUD/query functions.

### 4.2 Auth and permissions

`lib/auth/admin-auth.ts` is the single entry point:

- `getAdminSession()` — wrapped in React `cache()` so a layout and every page
  under it resolve the session once per request. Reads Supabase claims, looks up
  the `users` row by `supabase_uid`, returns `null` if missing or `!isActive`,
  touches `lastUsedAt`, and flattens role permissions to `string[]`.
- `hasPermission(session, key)`
- `hasPagePermission(key)` — page-level guard (renders `access-denied.tsx`).
- `requireApiPermission(key)` — returns `{ session }` or `{ error: NextResponse }`
  (401 / 403). **Every** admin Route Handler starts with this.

**Permission codes** (seeded in `prisma/seed.ts`):

| Code | Group | Covers |
|---|---|---|
| `bookings.manage` | Operations | Bookings, live courts, walk-ins |
| `customers.manage` | Operations | Customers, credit ledger, adjustments |
| `coupons.manage` | Operations | Coupons |
| `settings.manage` | Settings | All of `/admin/settings/*` except users |
| `users.manage` | Settings | Users and roles |
| `reports.view` | Reports | The four reports |

Roles: `admin` (all permissions) and `staff` (Operations subset). The schema
also has a `UserPermission` table with a `grant | revoke` effect for per-user
overrides — note `getAdminSession()` currently resolves permissions from the
**role only**, so per-user overrides are modeled but not yet applied.

### 4.3 Data conventions

- **BigInt ids everywhere**, plus a `uuid` column on most entities. `lib/prisma.ts`
  patches `BigInt.prototype.toJSON` so ids serialize as strings — API responses
  carry ids as strings, and route handlers convert back with
  `parseIdParam()` (`lib/params.ts`, validates `^\d+$`, else 400).
- **Snake_case in the DB, camelCase in Prisma** — every field uses `@map`, every
  model uses `@@map`.
- **Soft delete** via `deletedAt` on most entities. Lists filter
  `where: { deletedAt: null }`; there is a parallel `listDeletedX()` and a
  `POST /[id]/restore` route, surfaced in the UI by `deleted-items-sheet.tsx`.
  `isActive` is a *separate* concept — active/suspended, not deleted.
- **Audit columns**: `createdBy` / `updatedBy` (user BigInt), `createdAt`,
  `updatedAt`. `lib/core/actors.ts` (`withActorNames`) resolves those ids to
  names for display; `actor-cell.tsx` renders them.
- **`internalNote`** appears on nearly every model — staff-only free text, and
  the schema comment is explicit: *never shown to the customer*. Shared input
  component: `internal-note-field.tsx`.
- **Statuses are lowercase snake strings**, not Postgres enums, with the allowed
  values exported as `as const` tuples from `lib/core/*` and fed to `z.enum()`.
  `formatEnum()` in `lib/format.ts` renders them (`on_leave` → "On Leave") —
  nothing user-facing should show the raw value.
- **Money** is `Decimal(8,2)`. **Times** are `@db.Time`, handled through
  `lib/time.ts` (`hhmmToDate` / `dateToHHMM` / `hhmmTo12Hour`) — times are
  stored on the `1970-01-01` epoch date.
- **Error mapping**: Prisma `P2002` (unique violation) → `409` with a
  human-readable message. `BookingError` (`lib/core/bookings.ts`) carries
  domain failures out of the core layer.

### 4.4 Page pattern

Each admin page is a server component `page.tsx` that checks
`hasPagePermission(...)` and renders a `*-client.tsx` client component, which
fetches through SWR. Shared building blocks in `(dashboard)/_components/`:
`manage-filter-bar`, `table-sort`, `table-skeleton`, `record-view-dialog`,
`confirm-close`, `refresh-bar`, `brand-loader`, `access-denied`,
`deleted-items-sheet`, `customer-form`, `walkin-drawer`, `internal-note-field`,
`actor-cell`.

### 4.5 Languages (English / Khmer)

The customer Mini App supports English and Khmer (added 2026-10-23). The EN/KH
pill on Home switches every screen at once, with no reload.

- **What's translated:** all text the Mini App's own screens write: buttons,
  headings, labels, toasts, the app's own error messages, and dates.
- **What stays English:** server-sent messages (API `error` strings shown as-is),
  Telegram bot messages, and the admin dashboard. Names are never translated:
  Grand Sports, branch, court and court-type names, ABA, KHQR. Translating
  server and bot text is a planned later phase.
- **How the language is chosen:** the customer's pick, saved per device in
  `localStorage` (`gsc.lang`). With no pick yet, Telegram's `language_code`
  `km` means Khmer; anything else means English. The phone's own language is
  deliberately not used. Detection never saves; only a pick does.
- **Where it lives:** `app/(mini-app)/_i18n/`.
  - Dictionaries are `messages/en/<namespace>.ts` and `messages/km/<namespace>.ts`.
  - React code uses `useI18n()`, which gives `t`, `heading`, `rich`, `lang` and `setLang`.
  - Text built in callbacks or timers (toasts) uses `translateNow`.
  - Error messages kept in state are `UiMessage` keys, never finished strings.
  - Headings render through `HeadingText`.
- **Adding text:**
  1. Add the key to the `en` namespace file. English is the source.
  2. Add the Khmer to the matching `km` file, using the terms in `_i18n/glossary.md`.
  3. Render it with `t("ns.key")`.
  
  A missing Khmer string falls back to English at runtime. Three tests catch problems first:
  - `messages.test.ts` fails if a Khmer key is missing, a `{placeholder}` differs, or a leaf has the wrong shape.
  - `no-hardcoded-text.test.ts` scans the Mini App's `.tsx` files and fails on hard-coded English.
  - Names that stay English go in that test's `ALLOWED` list.
- **Khmer rules (user decisions):**
  - Polite everyday tone.
  - Credit is ក្រេឌីត (កាបូបលុយ also accepted), never ឥណទាន.
  - Western digits; money stays `$12.00`; times stay "6:00 PM".
  - Dates read "Sat, 24 តុលា", from `_i18n/dates.ts`.
- **Khmer typography:** CSS scoped to `html[lang="km"]` in `app/globals.css`.
  - Body text uses Kantumruy Pro.
  - Headings use `.font-headline`: Anton in English; Kantumruy Pro 700 with the same slant and gradient in Khmer.
  - Prices and numerals stay Anton.
  - For a Khmer-only layout fix, use the `km:` Tailwind variant (e.g. `km:leading-normal`), so English is untouched.
- **References:**
  - Design: `docs/superpowers/specs/2026-10-23-mini-app-khmer-design.md`.
  - Full English/Khmer string list for review: `docs/superpowers/plans/2026-10-23-mini-app-khmer-review.md`, regenerated by `_i18n/export-review.mjs`.

## 5. Data model

~25 models in `prisma/schema.prisma`. The parts worth knowing:

### Courts, types, and pricing

- `CourtType` → `Court` (a physical court, belongs to a `Branch`).
- **`CourtSlot` is per court *type*, not per court** — 24 rows (one per hour)
  seeded when a court type is created, unique on `(courtTypeId, hour)`. Each row
  carries `status` (`open | closed`) and **six rate columns**: full-court and
  per-person prices for each of three tiers — weekday, weekend, holiday.
  Weekday is the required base for an open hour; weekend/holiday are optional
  overrides that fall back to weekday (validated in app code, not the DB).
  Pricing being per-hour is what makes peak/off-peak possible.
- **Holiday is a manual per-booking staff choice**, never derived from a calendar.
  `defaultRateTierForDate()` in `lib/core/court-slots.ts` only distinguishes
  weekday from weekend; the walk-in drawer can override to holiday.
- Pricing moved location three times during the build (court slot → court type →
  back to court slot); the migration names record this. Current truth: **on
  `CourtSlot`**.

### Two distinct kinds of "unavailable"

| | `CourtMaintenance` | `CourtSlotBlock` |
|---|---|---|
| Scope | A whole court over a **date range** | One court, one **date, one hour** |
| Flips `Court.status` | Yes | No |
| Extra | `reason` required, `endsAt` nullable (open-ended), `existingBookingsPolicy` | Optional `reason` |
| Unblock | `resolvedAt` | Delete the row |

`existingBookingsPolicy` is one of `block_new_only | flag_for_review | cancel`.
Refunds under the `cancel` policy are **handled manually by staff** — not automated.

### Bookings

- `Booking` — one court per booking (multi-court was explicitly declined), with
  `pricingMode` (`full_court | per_person`), `rateTier`, `peopleCount` vs.
  `billedPeople`, `subTotal` / `discountTotal` / `total`, optional `trainerId`
  and `couponId`. An ABA booking is `pending` for `BOOKING_HOLD_MINUTES` (3)
  from its `createdAt`; there is no stored expiry (`hold_expires_at` removed
  2026-10-13).
- Statuses: `pending | confirmed | completed | cancelled | expired | failed`.
- **`BookingSlot` is where the double-booking guarantee lives**:
  `@@unique([courtId, slotDate, hour])`. Keyed on the *physical court*, not
  `courtSlotId`, precisely because a court slot's rule is shared across every
  court of that type.

### Money and credits

- `Payment` → optional `BookingPaymentAllocation` (splitting a booking across
  methods/coupon) → `CouponRedemption`.
- `PaymentMethod` seeded: `cash`, `card` (channel `staff`), `khqr`, `bank`
  (channel `system`).
- **`CreditHistoryLog` is the source of truth** for credit;
  `Customer.creditBalance` is explicitly a cache (the schema says so).
  Every entry carries `amount`, `balanceAfter`, and an `action`.
- `CreditPackage` — tiered top-up bundles with an optional `badge`.
- `CreditAdjustmentType` — the taxonomy behind manual staff credit adjustments.

### Customers

Beyond the basics, the model carries `dateOfBirth`, `gender`, `address`, and
**emergency contact name/phone** — the schema comment gives the reason plainly:
a sports venue takes injuries and whoever is at the counter needs someone to call.

**The walk-in placeholder customer** is a seeded row with the fixed UUID
`00000000-0000-0000-0000-000000000001` (`lib/walkin.ts`), named "General
Customer". It exists so a walk-in booking can attach to *something* when the
guest isn't worth a record. Its `creditBalance` stays 0 **by convention — never
top it up.**

## 6. Features built

**Operations:** Live Courts (polling availability grid with branch / court-type /
sport filters), Bookings (list, detail dialog, edit, cancel), walk-in booking
drawer, Customers (list, form, credit ledger dialog, manual credit adjustment),
Coupons.

**Settings:** Branches, Courts, Court Types (+ per-type slot editor), Sports,
Trainers, Credit Packages, Credit Adjustment Types, Maintenance, News banners,
Users & Roles. Plus a staff Profile page.

**The four reports** (`reports.view`, all CSV-exportable via `lib/csv.ts`) —
these are contract deliverables from `feature.md`, deliberately built as four
specific read-only query views rather than a BI dashboard:

1. Coupon usage
2. Customer credit
3. Customer bookings
4. Customer payments

## 7. Business rules

Confirmed rules from `ARCHITECTURE.md` (sourced from the live prototype's
Help/FAQ and admin UI, not from `feature.md`). **Most are not yet implemented** —
they are customer-flow rules, and the customer flow does not exist.

- **Cancellation:** ≥2h before the session = 100% refund as credits; <2h = no
  refund, blocked client-side.
- **Modifications:** capped at 2 per booking, shown to the customer as a counter.
  Price differences settle both ways — customer pays more, or is auto-refunded
  the difference as credits.
- **Booking window:** up to 30 days in advance.
- **Price lock:** a booking keeps the price it was made at, even if rates change.
- **Credit top-up is tiered with bonus packages** (e.g. 15 credits for $14, up to
  200), never a flat 1:1.
- **Walk-ins** support Cash / Card / Credits and either pricing mode.

### Explicitly declined (decisions, not oversights)

- Multi-court bookings (one booking spanning several courts) — kept out to keep
  one court per booking row.
- A "Points" field on customers — prototype scaffolding, always 0, no purpose.
- BI dashboard / forecasting / generic data-export center — the four specific
  reports were chosen instead, matching the signed spec.
- A "Reset All Data" danger-zone tool — a testing utility, not a requirement.

## 8. Divergences: design doc vs. as-built

Read these before trusting `ARCHITECTURE.md` as a spec.

| Topic | `ARCHITECTURE.md` says | Reality in code |
|---|---|---|
| Customer surface | Telegram Mini App | **Not built.** Placeholder root page. No Telegram integration beyond a `Customer.telegramId` column |
| Double-booking guarantee | Postgres **exclusion constraints** (`btree_gist`, `tsrange`) — the "creative approach" the design was built around | A plain `@@unique([courtId, slotDate, hour])` on `booking_slots`. No `EXCLUDE` clause exists in any migration |
| Booking conflict error | Catch Postgres `23P01` | Would be `P2002` / `23505` under the unique-constraint approach — `TODOS.md`'s T3 entry is written against the old design |
| Trainer double-booking (T9) | Exclusion constraint on `(trainer_id, tsrange)` | Not present. `BookingSlot.trainerId` exists but is not uniquely constrained |
| Payments | ABA PayWay + KHQR + webhooks | **No webhook route, no payment routes.** The `Payment` model and `abaPaymentMethod` column exist; nothing writes them through a gateway yet |
| 15-min payment hold (T8) | Hold + expiry background job | 3-minute hold measured from `Booking.createdAt` (`hold_expires_at` removed 2026-10-13); no background job — `expireStaleBookingHolds` runs opportunistically (availability / Live Courts reads, new Mini App bookings) |
| Live courts | SSE/WebSocket, then revised to polling | **Polling**, as revised — `lib/core/live-courts.ts` + `GET /api/admin/live-courts` |
| Per-user permissions | — | `UserPermission` (grant/revoke) is modeled but not read by `getAdminSession()` |
| Concurrency test (T6) | Half-day budgeted, a Success Criterion | **No test suite exists in the repo at all** |

**Task status, roughly:** T13 (polling endpoint) and T10 (maintenance model +
enforcement) are done; T11 (news) is done on the admin side, with no customer
feed to show it. T1, T2, T8, T9, T12 all depend on payments/ABA and are not
started. T3 needs rewriting for the unique-constraint design. T6 is not started.

## 9. Setup, environment, and credentials

Full runbook: [`RUNNING.md`](RUNNING.md). Short version:

```bash
pnpm install
cp .env.example .env          # fill in real values
pnpm exec prisma migrate deploy
pnpm run db:seed              # required: roles, permissions, admin, walk-in customer, payment methods
pnpm run db:seed:sample       # optional: realistic data across every feature
pnpm dev                      # http://localhost:3000/admin
```

Env vars, all from the Supabase dashboard: `DATABASE_URL` (pooled), `DIRECT_URL`
(direct — Prisma migrations need it), `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`
(**server-only, never expose to the browser** — the seed uses it for the Supabase
Auth admin API).

Scripts: `db:seed`, `db:seed:sample` (idempotent), `db:reset:sample`,
`prisma:generate`, `prisma:migrate`, `prisma:studio`, `lint`. Note `build` runs
`prisma generate && prisma migrate deploy && next build` — **a deploy migrates
production automatically.**

**Dev credentials** — plaintext placeholders in `prisma/seed.ts`; change before
this touches anything real:

| Role | Email | Password | From |
|---|---|---|---|
| Admin | `admin@grandsports.local` | `changeme123` | `db:seed` |
| Staff | `frontdesk@grandsports.local` | `frontdesk123` | `db:seed:sample` — useful for testing permission boundaries |

## 10. Design system

Full detail: [`DESIGN.md`](DESIGN.md). The essentials:

- **Mockup status matters.** Of 16 mockups, only **Customer Home** and **Admin
  Login** carry the final "Premium Pass" direction (real venue photography, the
  brand's athletic display type, gradient restricted to one moment per screen).
  The other 14 are **Round 6** — structurally correct but using an earlier flat
  treatment that was reviewed and rejected as generic. **Build against Round 6
  layout and behavior, not its visual style.**
- Bilingual English/Khmer: the Mini App is built in both languages. See §4.5. Khmer headings use Kantumruy Pro 700, slanted, per `DESIGN.md`.
- Motion, iconography, and component rules are locked in `DESIGN.md`.
- Only one clean hero-usable venue photo exists — every hero currently reuses it.

## 11. Open questions and risks

From `ARCHITECTURE.md` and `TODOS.md`, still open:

- **ABA PayWay merchant account** — sandbox vs. production credentials, and how
  far merchant onboarding has got. This gates the whole payment path and every
  P0/P1 webhook TODO.
- **Ops Telegram group** — needs creating and its chat ID captured before any
  notification wiring.
- **Telegram dark theme** — adapt to the host theme or force light? All mockups
  assume light. Needs deciding *before* customer frontend work, since retrofitting
  touches every screen.
- **Additional venue photography** — client-dependent, external.
- **Hosting cost ownership** — Supabase/Vercel paid tier: inside the build fee or
  billed to the client?
- **Prototype data carryover** — 13 real users, 39 bookings and real revenue
  history exist in the current prototype; migration was never scoped. Worth
  confirming that starting fresh is acceptable.
- **Figma fidelity** — the `.fig` scene graph was Kiwi-binary and unparseable;
  the fallback (proceed on proposal screenshots after 2026-08-26) has now passed
  its trigger date, so pixel-accurate polish is a warranty-period follow-up.

## 12. Working agreements

- **`AGENTS.md` / `CLAUDE.md`**: this is Next.js 16 with breaking changes vs.
  common training data. Read the relevant guide in `node_modules/next/dist/docs/`
  before writing framework code. That instruction block is regenerated by
  `next dev` — commit it with your work rather than reverting it.
- Follow the layer split in §4: routes stay thin, logic lives in `lib/core`.
- Use `lodash-es` and the existing `lib/` helpers rather than hand-rolling;
  the codebase is consistent about this.
- There is currently **no test suite**. The concurrency test around the
  double-booking guarantee (T6) is the one explicitly promised piece of testing.
