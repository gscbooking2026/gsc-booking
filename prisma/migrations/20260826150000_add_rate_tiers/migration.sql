-- Court types now carry three pricing tiers (weekday/weekend/holiday) instead of
-- one flat rate. Weekday is the required base price; the existing single rate is
-- backfilled into it. Weekend/holiday start blank and fall back to weekday until
-- an admin sets an override (app-layer behavior, not enforced here).
ALTER TABLE "court_types" ADD COLUMN "weekday_full_court_rate" DECIMAL(8,2);
ALTER TABLE "court_types" ADD COLUMN "weekday_per_person_rate" DECIMAL(8,2);
ALTER TABLE "court_types" ADD COLUMN "weekend_full_court_rate" DECIMAL(8,2);
ALTER TABLE "court_types" ADD COLUMN "weekend_per_person_rate" DECIMAL(8,2);
ALTER TABLE "court_types" ADD COLUMN "holiday_full_court_rate" DECIMAL(8,2);
ALTER TABLE "court_types" ADD COLUMN "holiday_per_person_rate" DECIMAL(8,2);

UPDATE "court_types" SET
  "weekday_full_court_rate" = "full_court_rate",
  "weekday_per_person_rate" = "per_person_rate";

ALTER TABLE "court_types" DROP COLUMN "full_court_rate";
ALTER TABLE "court_types" DROP COLUMN "per_person_rate";

-- Bookings record which tier was applied. Existing rows predate tiers, so they're
-- backfilled as "weekday" (the base rate they were actually charged).
ALTER TABLE "bookings" ADD COLUMN "rate_tier" VARCHAR(255);
UPDATE "bookings" SET "rate_tier" = 'weekday';
ALTER TABLE "bookings" ALTER COLUMN "rate_tier" SET NOT NULL;
