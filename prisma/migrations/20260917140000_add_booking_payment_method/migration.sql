-- How a staff-created walk-in booking was settled at the counter.
--
-- Nullable, with no backfill: every booking that exists today either came from
-- the Mini App (evidenced by its own payments / credit_history_logs rows) or
-- was a walk-in recorded before staff were asked how it was paid. Guessing a
-- method for those would invent financial history, so they stay null and the
-- admin UI renders them as "".
--
-- ON DELETE SET NULL matches every other optional FK Prisma generates for this
-- schema (trainer_id, coupon_id): retiring a payment method must never delete
-- the bookings that referenced it.
ALTER TABLE "bookings" ADD COLUMN "payment_method_id" BIGINT;

ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_payment_method_id_fkey"
  FOREIGN KEY ("payment_method_id") REFERENCES "payment_methods"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- 'cash' is now looked up by code on the walk-in write path, exactly the way
-- 'credits' and 'khqr' are — and for the same reason those two got a migration
-- of their own (20260917120000_seed_system_payment_methods): deploys run
-- `prisma migrate deploy`, never `db:seed`, so a row that only exists in
-- prisma/seed.ts is not guaranteed on a deployed database. Without this, the
-- first walk-in paid in cash would 422 on a database that was never seeded.
--
-- Idempotent via the payment_methods_code_key unique index; every NOT NULL
-- column is supplied explicitly (uuid has no database default — Prisma
-- generates it client-side — so gen_random_uuid() stands in).
INSERT INTO "payment_methods" ("uuid", "name", "code", "channel", "is_active", "created_at")
VALUES (gen_random_uuid(), 'Cash', 'cash', 'staff', true, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
