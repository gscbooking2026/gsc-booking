-- Multi-court booking (2026-12-04): which bookings one payment paid, and how
-- much of the payment went to each. SUM(allocate_amount) = payments.amount.
-- CreateTable
CREATE TABLE "payment_bookings" (
    "id" BIGSERIAL NOT NULL,
    "payment_id" BIGINT NOT NULL,
    "booking_id" BIGINT NOT NULL,
    "allocate_amount" DECIMAL(8,2) NOT NULL,
    "created_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3),

    CONSTRAINT "payment_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_bookings_payment_id_booking_id_key" ON "payment_bookings"("payment_id", "booking_id");

-- CreateIndex
CREATE INDEX "payment_bookings_booking_id_idx" ON "payment_bookings"("booking_id");

-- AddForeignKey
ALTER TABLE "payment_bookings" ADD CONSTRAINT "payment_bookings_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_bookings" ADD CONSTRAINT "payment_bookings_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: one row for every existing payment that has a booking.
INSERT INTO "payment_bookings" ("payment_id", "booking_id", "allocate_amount", "created_at", "updated_at")
SELECT "id", "booking_id", "amount", "created_at", NOW()
FROM "payments" WHERE "booking_id" IS NOT NULL;
