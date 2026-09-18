# Running the project

Start-to-finish setup for a local dev machine: install, configure, migrate,
seed, run. For what the app *is* and how it's put together, see
[`../README.md`](../README.md) and [`ARCHITECTURE.md`](ARCHITECTURE.md).

Everything below is run from the repo root.

## 1. Prerequisites

| Requirement | Notes |
|---|---|
| Node.js 22+ | `node -v` |
| pnpm 11.23.0 | pinned by `packageManager` in `package.json` — `corepack enable pnpm` picks up the right version automatically |
| A Supabase project | Postgres + Auth. Either the team's shared instance (ask for the `.env` values) or a fresh free-tier one of your own |

The seed scripts create staff **Supabase Auth** users, not just database rows,
so a reachable Supabase project is required before you can seed — a Postgres
URL on its own isn't enough.

## 2. Install packages

```bash
pnpm install
```

Then generate the Prisma client (there's no `postinstall` hook — `pnpm build`
generates it, but `pnpm dev` expects it to already exist):

```bash
pnpm exec prisma generate
```

Re-run `prisma generate` any time `prisma/schema.prisma` changes.
`prisma migrate dev` (step 4) does it for you.

## 3. Configure the environment

```bash
cp .env.example .env
```

Fill in all five values — the app and the seeds both fail without them:

| Variable | Where to find it |
|---|---|
| `DATABASE_URL` | Supabase → Settings → Database → **pooled** connection string (port 6543, `?pgbouncer=true`). Used by the running app. |
| `DIRECT_URL` | Supabase → Settings → Database → **direct** connection string (port 5432). Used for migrations, which can't run through the pooler. |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Settings → API |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase → Settings → API |
| `SUPABASE_SECRET_KEY` | Supabase → Settings → API — server-only, never expose it to the browser |

`.env` is gitignored. Next.js loads it for the app; the seed scripts load it
themselves via `dotenv`.

## 4. Run migrations

Applying the existing migration history to a database (the normal case — new
machine, fresh Supabase project, CI, deploy):

```bash
pnpm exec prisma migrate deploy
```

Only when you've **changed `prisma/schema.prisma`** and want a new migration
written for it:

```bash
pnpm exec prisma migrate dev --name what_changed   # or: pnpm run prisma:migrate
```

That writes a folder under `prisma/migrations/`, applies it, and regenerates
the Prisma client. Commit the migration folder with the schema change.

## 5. Seed data

### Base seed — required

```bash
pnpm run db:seed
```

Creates the data the app can't run without: permissions, the `admin` and
`staff` roles, the Admin user (in both Postgres and Supabase Auth), the
walk-in customer placeholder, and payment methods. It upserts, so it's safe
to re-run.

### Sample seed — optional, but do it

```bash
pnpm run db:seed:sample
```

Fills the app with realistic data to click through: branches, court types,
courts and their hourly slots with rates, games, trainers, coupons,
customers, credit history, and bookings across past/present/future dates —
plus the Staff user, for checking permission boundaries.

It's guarded: if the branch `Grand Sports — Phnom Penh` already exists it
prints a message and exits without touching anything. To start the sample
data over:

```bash
pnpm run db:reset:sample   # deletes only sample data — never the base seed
pnpm run db:seed:sample
```

## 6. Run the app

```bash
pnpm dev
```

- Customer-facing site (placeholder): <http://localhost:3000>
- Staff dashboard: <http://localhost:3000/admin> → redirects to `/admin/login`

Sign in with:

| Role | Email | Password | From |
|---|---|---|---|
| Admin | `admin@grandsports.local` | `changeme123` | `db:seed` |
| Staff | `frontdesk@grandsports.local` | `frontdesk123` | `db:seed:sample` |

Both are dev placeholders defined in the seed scripts — change the Admin
password before this database holds anything real.

## ABA PayWay (Mini App top-ups)

The Mini App's credit top-up flow pays through ABA PayWay. Five env vars
drive it, all read by `paywayConfig()` in `lib/payments/payway.ts`:

| Variable | Where it comes from |
|---|---|
| `ABA_PAYWAY_BASE_URL` | PayWay merchant portal. A multi-segment path — e.g. `https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/` — not a bare host. A trailing slash is optional; `postForm` in `lib/payments/payway.ts` strips it before joining, so either form works. |
| `ABA_PAYWAY_MERCHANT_ID` | PayWay merchant portal. |
| `ABA_PAYWAY_API_KEY` | PayWay merchant portal — the HMAC-SHA512 secret every request and callback is signed with. Never log it, never expose it to the client. |
| `ABA_PAYWAY_RETURN_URL` | Set by you: the publicly reachable URL PayWay pushes payment results to, i.e. this app's `/api/payments/aba/callback`. Sent to PayWay base64-encoded. |
| `ABA_PAYWAY_CONTINUE_SUCCESS_URL` | Set by you: the app's public origin. Booking checkouts append `/book?tranId=…` to it, so the customer lands on the one screen that offers to resume an unfinished payment. |
| `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` | The bot the Mini App runs under, without the `@`. Used to build PayWay's `return_deeplink`, which is how the ABA app sends the payer back to Telegram after they pay. Unset means no return link — payments still work, the customer just isn't carried back. |
| `NEXT_PUBLIC_TELEGRAM_MINI_APP_SHORT_NAME` | The Mini App's short name in BotFather — the last part of `https://t.me/<bot>/<short_name>`. With it, the return link reopens the Mini App itself (`tg://resolve?domain=<bot>&appname=<short_name>`); leave it blank and the return link reopens the bot chat instead, leaving the customer one menu-button tap from being back. |

All five are required — `paywayConfig()` throws listing whichever are
missing, and both the checkout and callback routes fail closed without them.

### Why local dev needs no tunnel

PayWay cannot reach `localhost`, so `ABA_PAYWAY_RETURN_URL` — the push-back
webhook, `/api/payments/aba/callback` — only ever fires against a deployed or
tunnelled URL. Locally that address is unreachable from PayWay's side, and
the webhook simply never arrives.

That's fine: the Mini App also polls `/api/customer/payments/[tranId]`
(`POLL_INTERVAL_MS` in `topup-confirming.tsx`) while the confirming card is on
screen,
and that poll asks ABA directly via `checkTransaction` — a full second
settlement path, not a fallback shim for the webhook. Either path alone
settles a payment and writes the ledger row; `settlePayment` is written so
whichever gets there first wins and the other becomes a no-op. So local
development works end-to-end on the poll path with no tunnel at all — only a
webhook-specific scenario (below) needs one.

Precisely: the poll settles independently **whenever the customer opens the My
Bookings screen** with an unsettled top-up — not only when they reopen the
top-up flow. `TopUpConfirming` mounts with that screen and looks an unsettled
payment up via `GET /api/customer/payments/open` on mount, rather than
depending on an in-memory `tranId` that the hand-off to ABA's checkout (which
leaves the Mini App entirely, and is now the only way a top-up is paid) is
expected to lose.

This is wider than it used to be, and deliberately so. While the top-up was a
sheet, the resume effect was gated on that sheet being open, so a customer who
reopened the Mini App, saw a stale balance and never tapped back into the sheet
was not recovered. Moving the wait out of the sheet and onto the screen closed
that case. What the poll still cannot do is settle for a customer who never
returns at all — that one is the webhook's alone, which is exactly why
`PUSH_BACK_HASH_ORDER` below matters in production even though local dev never
needs it.

### Sandbox verification checklist

Unrun. The five vars above are empty placeholders in this environment — no
real sandbox credentials, and no deployed or tunnelled URL PayWay could
reach — so none of this has been exercised. Whoever holds the real ABA
sandbox credentials should fill in `.env`, deploy or tunnel to get
`ABA_PAYWAY_RETURN_URL` reachable, and work this table before the feature
goes anywhere near real money. Keep it as the regression checklist for any
future payment change, too.

| # | Scenario | How | Expected | Needs a PayWay-reachable URL? |
|---|---|---|---|---|
| 1 | Happy path | Buy a package, pay in sandbox | `payments.status = confirmed`, one `credit_history_logs` row, `customers.credit_balance` up by exactly `credits_granted` | No |
| 2 | Poll-only | Point `ABA_PAYWAY_RETURN_URL` at an unroutable host, pay | Still settles via poll, one ledger row | No |
| 3 | Webhook-only | Pay, close the Mini App immediately | Still settles via push-back, one ledger row | **Yes** |
| 4 | The race | Pay while polling, with the webhook reachable | Exactly **one** ledger row — the case the whole design exists for | **Yes** |
| 5 | Duplicate delivery | Replay the captured callback body | `200 OK`, no second ledger row, balance unchanged | **Yes** |
| 6 | Declined | Decline in sandbox | `status = failed`, no ledger row | No |
| 7 | Expired | Open a checkout, wait past `TOPUP_LIFETIME_MINUTES` (3 min), poll | `status = expired`; a later approval still settles (top-up rule) | No |
| 8 | Forged callback | `curl` a fabricated push-back at `/api/payments/aba/callback` | `400`, nothing written | No |
| 9 | Amount mismatch | Edit the package price mid-checkout, then pay | Refuses to settle, logs the mismatch, **no** ledger row | No |

Run scenario 9 deliberately rather than skip it — it's the only check
standing between an admin's mid-flight price edit and a wrong credit grant,
and the reason `creditsGranted` is snapshotted at checkout time at all.

### Three things that ship unverified

All three are guesses made without ever seeing real ABA traffic, and all
three must be confirmed (or corrected) during that first sandbox run:

1. **`PUSH_BACK_HASH_ORDER`** in `app/api/payments/aba/callback/route.ts` is a
   guess at which fields, and in what order, ABA's push-back hash covers.
   If it's wrong, every real callback fails signature verification and gets
   rejected with a logged 400. The poll path settles independently whenever
   the customer reopens the Mini App on that top-up (see "Why local dev
   needs no tunnel" above) — but push-back settlement silently does nothing
   until it's corrected, and a customer who never returns to the Mini App
   gets no credit at all until it is. The route's own comment above that
   constant carries the 3-step procedure for fixing it (deploy/tunnel, point
   the return URL at it, log a real push-back body and read the true field
   order off it).
2. **The push-back body encoding** is exactly as unverified as the hash
   order above, and fails the same way. `callback/route.ts` parses the raw
   request body as `application/x-www-form-urlencoded`
   (`Object.fromEntries(new URLSearchParams(raw))`). If ABA actually posts
   JSON or multipart instead, `fields.hash` comes back `undefined` and every
   callback 400s with "Invalid signature" — indistinguishable from a wrong
   `PUSH_BACK_HASH_ORDER` by symptom alone, but the 3-step fix above only
   corrects field order, not encoding. The test suite signs and posts
   urlencoded fixtures, which proves the route is internally consistent, not
   that ABA's real push-back is urlencoded — that still needs a captured,
   real delivery to confirm.
3. **The `paymentOption → {checkoutQrUrl, abapayDeeplink}` mapping** is
   inferred from how the client threads those fields through, not exercised
   against real ABA traffic. Both are now read by `/pay/open`
   (`app/pay/open/route.ts`) rather than by the Mini App — the top-up no longer
   renders a KHQR of its own — so confirm that route gets a usable
   `abaDeeplink` and a PayWay `abaCheckoutUrl` for a real transaction.

### Ledger reconciliation

After working the checklist above, confirm the ledger actually reconciles:

```sql
SELECT p.tran_id, p.amount, p.credits_granted, p.status,
       COUNT(l.id) AS ledger_rows, SUM(l.amount) AS credited
FROM payments p
LEFT JOIN credit_history_logs l ON l.payment_id = p.id
WHERE p.purpose = 'topup'
GROUP BY p.id
ORDER BY p.created_at DESC;
```

Expected: every `confirmed` row has **exactly one** ledger row with
`credited = credits_granted`. Every non-confirmed row has **zero**. Any
other combination is a money bug — stop and investigate before shipping.

## Deploying to Vercel

The build script applies migrations, so a deploy migrates before the app is
built:

```
build: prisma generate && prisma migrate deploy && next build
```

Note this is the same `pnpm build` you'd run locally — it migrates whichever
database `.env` points at, so don't run it against a `.env` you don't want
migrated.

Two things this depends on:

- **`DIRECT_URL` must be set in the Vercel project's environment variables**,
  alongside the other four. `migrate deploy` can't run through the pooler,
  and the build fails if it's missing.
- A migration that fails **fails the deploy**, so the old deployment keeps
  serving. Write migrations that the currently-running version can survive —
  a deploy applies them before the new code is live.

## Quick reference

```bash
pnpm install                     # install packages
pnpm exec prisma generate        # regenerate the Prisma client
pnpm exec prisma migrate deploy  # apply existing migrations
pnpm exec prisma migrate dev     # create + apply a new migration
pnpm run db:seed                 # base data (required)
pnpm run db:seed:sample          # demo data (optional)
pnpm run db:reset:sample         # wipe demo data only
pnpm exec prisma studio          # browse the DB in a GUI
pnpm dev                         # dev server
pnpm build && pnpm start         # production build + serve (applies migrations)
pnpm lint                        # ESLint
pnpm exec tsc --noEmit           # typecheck
```

## From scratch, in order

```bash
pnpm install
pnpm exec prisma generate
cp .env.example .env             # then fill it in
pnpm exec prisma migrate deploy
pnpm run db:seed
pnpm run db:seed:sample
pnpm dev
```

## Troubleshooting

**`@prisma/client did not initialize yet`** — run `pnpm exec prisma generate`.

**Migrations hang or fail against the pooler** — `DIRECT_URL` is missing or
points at port 6543. Migrations need the direct (5432) connection.

**Seeds throw on `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_SECRET_KEY`** — those
are non-null-asserted in the seed scripts, so an absent value fails at the
Supabase client rather than with a friendly message. Check `.env`.

**Login rejects the seeded credentials** — the Supabase Auth user lives in the
Supabase project, the role assignment in Postgres. If you switched one and not
the other, they've drifted apart; re-run `pnpm run db:seed` against the pair
you're actually pointed at.

**`Sample data already present — skipping`** — that's the guard in
`db:seed:sample`. Use `pnpm run db:reset:sample` first if you want it fresh.
