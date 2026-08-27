-- A staff-only note on every manageable record, matching bookings.internal_note.

-- AlterTable
ALTER TABLE "branches" ADD COLUMN "internal_note" TEXT;
ALTER TABLE "courts" ADD COLUMN "internal_note" TEXT;
ALTER TABLE "games" ADD COLUMN "internal_note" TEXT;
ALTER TABLE "trainers" ADD COLUMN "internal_note" TEXT;
ALTER TABLE "court_maintenances" ADD COLUMN "internal_note" TEXT;
ALTER TABLE "credit_packages" ADD COLUMN "internal_note" TEXT;
ALTER TABLE "taxonomies" ADD COLUMN "internal_note" TEXT;
ALTER TABLE "news_banners" ADD COLUMN "internal_note" TEXT;
ALTER TABLE "users" ADD COLUMN "internal_note" TEXT;
ALTER TABLE "coupons" ADD COLUMN "internal_note" TEXT;

-- Court types already carried a staff note under a vaguer name.
ALTER TABLE "court_types" RENAME COLUMN "note" TO "internal_note";
