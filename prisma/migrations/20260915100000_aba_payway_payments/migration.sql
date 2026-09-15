-- A top-up buys credits, not a court, so a payment no longer requires a booking.
ALTER TABLE "payments" ALTER COLUMN "booking_id" DROP NOT NULL;

ALTER TABLE "payments"
  ADD COLUMN "credit_package_id" BIGINT,
  ADD COLUMN "credits_granted" DECIMAL(8,2),
  ADD COLUMN "tran_id" VARCHAR(20),
  ADD COLUMN "aba_apv" VARCHAR(255),
  ADD COLUMN "aba_status_code" INTEGER,
  ADD COLUMN "attributes" JSONB,
  ADD COLUMN "expires_at" TIMESTAMP(3);

-- The table has never held a row (nothing in the app writes payments yet), so
-- tran_id can go straight to NOT NULL with no backfill.
ALTER TABLE "payments" ALTER COLUMN "tran_id" SET NOT NULL;

CREATE UNIQUE INDEX "payments_tran_id_key" ON "payments"("tran_id");

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_credit_package_id_fkey"
  FOREIGN KEY ("credit_package_id") REFERENCES "credit_packages"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- bookingId is now optional, so Prisma's default referential action for the
-- relation changes from RESTRICT to SET NULL; recreate the FK to match, or a
-- later `prisma migrate dev` would detect drift and generate a follow-up
-- migration to make the same change.
ALTER TABLE "payments" DROP CONSTRAINT "payments_booking_id_fkey";
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_booking_id_fkey"
  FOREIGN KEY ("booking_id") REFERENCES "bookings"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
