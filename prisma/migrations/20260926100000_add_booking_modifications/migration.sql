-- Customer booking modifications (Mini App, 2026-09-26).
--
-- Additive only: a per-booking counter defaulting to 0 (the 2-change cap),
-- and the request/history table. No existing row changes meaning.

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "modification_count" SMALLINT NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "booking_modifications" (
    "id" BIGSERIAL NOT NULL,
    "booking_id" BIGINT NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "court_id" BIGINT NOT NULL,
    "slot_date" DATE NOT NULL,
    "hours" JSONB NOT NULL,
    "old_total" DECIMAL(8,2) NOT NULL,
    "new_sub_total" DECIMAL(8,2) NOT NULL,
    "new_discount_total" DECIMAL(8,2) NOT NULL,
    "new_total" DECIMAL(8,2) NOT NULL,
    "difference" DECIMAL(8,2) NOT NULL,
    "credit_applied" DECIMAL(8,2) NOT NULL,
    "bank_due" DECIMAL(8,2) NOT NULL,
    "payment_id" BIGINT,
    "status" VARCHAR(255) NOT NULL,
    "reason" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applied_at" TIMESTAMP(3),

    CONSTRAINT "booking_modifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "booking_modifications_payment_id_key" ON "booking_modifications"("payment_id");

-- CreateIndex
CREATE INDEX "booking_modifications_booking_id_idx" ON "booking_modifications"("booking_id");

-- AddForeignKey
ALTER TABLE "booking_modifications" ADD CONSTRAINT "booking_modifications_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_modifications" ADD CONSTRAINT "booking_modifications_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

