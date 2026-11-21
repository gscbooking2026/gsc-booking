-- Per-hour add-ons (2026-11-18): an add-on is charged per booking (price ×
-- qty) or per hour (price × qty × booking hours). booking_add_ons copies the
-- unit and the hours charged, so a later Settings change never re-prices it.

-- AlterTable
ALTER TABLE "add_ons" ADD COLUMN "price_unit" VARCHAR(16) NOT NULL DEFAULT 'booking';

-- AlterTable
ALTER TABLE "booking_add_ons" ADD COLUMN "price_unit" VARCHAR(16) NOT NULL DEFAULT 'booking',
ADD COLUMN "hours" DECIMAL(4,1);
