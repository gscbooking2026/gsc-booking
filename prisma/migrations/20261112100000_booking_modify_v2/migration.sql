-- Modify booking v2: a modified booking keeps its number across versions.

-- DropIndex
DROP INDEX "bookings_no_key";

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "modified_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reference_booking_id" BIGINT;

-- CreateIndex
CREATE INDEX "bookings_no_idx" ON "bookings"("no");

-- CreateIndex
CREATE INDEX "bookings_reference_booking_id_idx" ON "bookings"("reference_booking_id");

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_reference_booking_id_fkey" FOREIGN KEY ("reference_booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One live row per (number, version); failed attempts don't hold a version.
-- Prisma can't express a partial unique index, so it lives here only.
CREATE UNIQUE INDEX "bookings_no_version_key"
  ON "bookings" ("no", "modified_count") WHERE "status" <> 'failed';
