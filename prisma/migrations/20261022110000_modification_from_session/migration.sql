-- The session a change moved from (2026-10-22). Applying a change releases
-- the old booking's slots, so without these the admin Change history can't
-- show when the original booking was. Changes applied before this stay null.

-- AlterTable
ALTER TABLE "booking_modifications" ADD COLUMN "from_slot_date" DATE,
ADD COLUMN "from_hours" JSONB;
