-- Modify = cancel + new booking (2026-10-16): a change cancels the old
-- booking and inserts a replacement with the same number. `no` is unique
-- together with modification_count (0, 1, 2 along a chain).

-- DropIndex
DROP INDEX "bookings_no_key";

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN "modified_from_id" BIGINT;

-- AlterTable
ALTER TABLE "booking_modifications" ADD COLUMN "new_booking_id" BIGINT;

-- CreateIndex
CREATE UNIQUE INDEX "bookings_modified_from_id_key" ON "bookings"("modified_from_id");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_no_modification_count_key" ON "bookings"("no", "modification_count");

-- CreateIndex
CREATE UNIQUE INDEX "booking_modifications_new_booking_id_key" ON "booking_modifications"("new_booking_id");

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_modified_from_id_fkey" FOREIGN KEY ("modified_from_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_modifications" ADD CONSTRAINT "booking_modifications_new_booking_id_fkey" FOREIGN KEY ("new_booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The carried-over paid amount on a replacement booking is allocated
-- against this method.
INSERT INTO "payment_methods" ("uuid", "name", "code", "channel", "is_active")
VALUES (gen_random_uuid(), 'Carried from earlier booking', 'carried', 'system', true)
ON CONFLICT ("code") DO NOTHING;
