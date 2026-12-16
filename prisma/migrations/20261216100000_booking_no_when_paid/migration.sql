-- A booking gets its number once it is real (2026-12-16): paid, or a staff
-- Pay later booking. One still being paid for by ABA, or whose payment never
-- came (`failed`), has none, so it no longer uses up a number.
-- Numbers already issued are kept, including those on old failed bookings.
ALTER TABLE "bookings" ALTER COLUMN "no" DROP NOT NULL;
