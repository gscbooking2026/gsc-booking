# The Grand Sports Center — Booking System

A single Next.js app serving both the customer-facing booking site (root
paths) and the staff admin dashboard (under `/admin`). Built on Next.js (App
Router), Prisma, and Supabase (Postgres hosting + Auth). See [`docs/`](docs/)
for the full architecture and design handoff.

## Stack

- **App/API:** Next.js 16 (App Router) — one app, one deploy. Admin pages
  live under `app/admin/`, admin API routes under `app/api/admin/*`. The
  customer-facing booking flow (not built yet) will live at the root paths.
- **Database:** Postgres, hosted on Supabase, accessed via Prisma (no
  Supabase RLS/`supabase-js` for data access — the API is the auth boundary)
- **Auth:** Supabase Auth (email + password) for staff login, scoped to
  `/admin/*` — the rest of the app is public
- **UI:** shadcn/ui + Tailwind CSS

> Setting up for the first time? [`docs/RUNNING.md`](docs/RUNNING.md) walks
> through install → env → migrations → seeding → dev server in order, with
> troubleshooting.

## Prerequisites

- Node.js 22+
- pnpm (`corepack enable pnpm` if you don't have it)
- Access to the project's Supabase instance (ask for `.env` values, or see
  below if you're setting up a fresh one)

## Setup

```bash
pnpm install
```

Copy the env template and fill in real values:

```bash
cp .env.example .env
```

You need, in `.env`:

| Variable                               | Where to find it                                                                             |
| -------------------------------------- | -------------------------------------------------------------------------------------------- |
| `DATABASE_URL`, `DIRECT_URL`           | Supabase Dashboard → Settings → Database (pooled + direct connection strings)                |
| `NEXT_PUBLIC_SUPABASE_URL`             | Supabase Dashboard → Settings → API                                                          |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase Dashboard → Settings → API                                                          |
| `SUPABASE_SECRET_KEY`                  | Supabase Dashboard → Settings → API (keep this server-only — never expose it to the browser) |

## Database

Apply migrations and seed base data (roles, permissions, the admin account,
the walk-in customer placeholder, and payment methods):

```bash
pnpm exec prisma migrate deploy
pnpm run db:seed
```

Optionally, populate realistic sample data across every feature (branches,
courts, court slots, trainers, coupons, customers, bookings, etc.) so there's
something to click through:

```bash
pnpm run db:seed:sample
```

Safe to re-run — it's a no-op if sample data already exists. To wipe just the
sample data and reseed fresh:

```bash
pnpm run db:reset:sample
pnpm run db:seed:sample
```

## Run

```bash
pnpm dev
```

Open **http://localhost:3000** for the (placeholder) customer-facing home
page, or **http://localhost:3000/admin** for the staff dashboard.

## Test credentials

Seeded by `db:seed` (Admin) and `db:seed:sample` (Staff). Sign in at
`/admin/login`:

| Role  | Email                         | Password       | Notes                                                                                                                             |
| ----- | ----------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Admin | `admin@grandsports.local`     | `changeme123`  | Full access — Settings, Users & Roles, everything                                                                                 |
| Staff | `frontdesk@grandsports.local` | `frontdesk123` | Only from `db:seed:sample` — scoped to Bookings/Customers/Coupons, no Settings access. Useful for checking permission boundaries. |

Change the Admin password before this touches anything real — it's a
plaintext dev placeholder in `prisma/seed.ts`.

## Other useful scripts

```bash
pnpm exec prisma studio         # browse the DB in a GUI
pnpm exec prisma migrate dev    # create + apply a new migration
pnpm lint                       # ESLint
```

## Project structure

```
app/
  admin/          # staff dashboard — app/admin/(dashboard)/* for the shell pages,
                   # app/admin/login/ for sign-in (the only public /admin route)
  (mini-app)/     # Telegram Mini App (customers) — a route group, so these are
                   # the site's root paths: / , /book , /bookings.
                   # _components/ and _lib/ are colocated to the group
  api/admin/      # admin API routes (Route Handlers)
  api/customer/   # Mini App API routes — same lib/core/* functions, customer auth
lib/
  core/           # shared business logic (bookings, credits, customers, reports…)
  auth/           # admin-auth.ts (Supabase Auth → role/permissions) and
                   # customer-auth.ts (Telegram initData → customer session)
  supabase/       # Supabase client helpers (server, browser, middleware, admin)
prisma/           # schema, migrations, seed scripts
components/       # shadcn/ui components
proxy.ts          # gates /admin/* and /api/admin/* behind a Supabase session
docs/             # architecture doc, design system, screen mockups
```

Both surfaces ship as one deployable app: `/admin` for staff, `/mini-app` for
customers inside Telegram, and one API where the write paths are shared. A
customer booking and a staff walk-in both go through `createWalkInBooking` in
`lib/core/bookings.ts` — they differ only in auth, validation strictness, and
who is recorded as having created the row.

To work on the Mini App in a browser (Telegram is the only thing that can mint
a valid `initData`), set `MINI_APP_DEV_CUSTOMER_ID` to a `customers.id` and open
http://localhost:3000 — it's ignored outside development.

# gsc-booking
