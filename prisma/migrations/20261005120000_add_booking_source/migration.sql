-- Where a booking came from (2026-10-05): mini_app | walk_in | phone_call.
-- Before this column the admin worked it out from created_by: no staff user
-- meant the Mini App made it. Existing rows are backfilled by that same rule;
-- every staff booking so far becomes walk_in (phone calls weren't recorded).
ALTER TABLE "bookings" ADD COLUMN "source" VARCHAR(255) NOT NULL DEFAULT 'walk_in';

UPDATE "bookings"
SET "source" = 'mini_app'
WHERE "created_by" IS NULL;
