-- Data migration, not a schema change.
--
-- The split-payment feature allocates the credit half of a booking against a
-- PaymentMethod row with code 'credits', looked up inside the booking
-- transaction with `findUniqueOrThrow` (lib/core/bookings.ts). That row is
-- created by prisma/seed.ts — but deploys run only
-- `prisma generate && prisma migrate deploy && next build` (package.json) and
-- never `db:seed` (docs/KNOWLEDGE.md says so explicitly), so on any database
-- seeded before the row was added to the seed list the lookup raises P2025 and
-- every split booking fails with a bare 500. The row has to arrive the way
-- every other deployed change arrives: as a migration.
--
-- 'khqr' is included on the same terms. It is looked up the same way by
-- createTopupPayment / createBookingPayment and is only present on existing
-- databases because it happened to be in the original seed — nothing
-- guarantees it on a database restored or provisioned without seeding.
--
-- Idempotent by `ON CONFLICT (code) DO NOTHING` against the
-- `payment_methods_code_key` unique index, so it is safe on an already-seeded
-- database (it inserts nothing there) and safe to re-run.
--
-- Every column the table declares NOT NULL is supplied explicitly:
--   id          BIGSERIAL, generated.
--   uuid        UUID NOT NULL with no database default (Prisma generates it
--               client-side via @default(uuid()), which does not exist for a
--               plain SQL INSERT) — so gen_random_uuid() supplies it.
--               Built in since PostgreSQL 13; this deployment runs 17.6.
--   is_active   BOOLEAN NOT NULL with no default — set true.
--   created_at  has DEFAULT CURRENT_TIMESTAMP but is written explicitly.
--   updated_at  nullable, left null exactly as an unedited seeded row is.
INSERT INTO "payment_methods" ("uuid", "name", "code", "channel", "is_active", "created_at")
VALUES
  (gen_random_uuid(), 'Credits', 'credits', 'system', true, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'KHQR', 'khqr', 'system', true, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
