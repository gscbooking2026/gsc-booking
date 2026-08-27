-- Pricing moves from the court type down to each of its hourly slots, so peak and
-- off-peak hours of the same court type can charge different rates.

-- AlterTable
ALTER TABLE "court_slots" ADD COLUMN "weekday_full_court_rate" DECIMAL(8,2);
ALTER TABLE "court_slots" ADD COLUMN "weekday_per_person_rate" DECIMAL(8,2);
ALTER TABLE "court_slots" ADD COLUMN "weekend_full_court_rate" DECIMAL(8,2);
ALTER TABLE "court_slots" ADD COLUMN "weekend_per_person_rate" DECIMAL(8,2);
ALTER TABLE "court_slots" ADD COLUMN "holiday_full_court_rate" DECIMAL(8,2);
ALTER TABLE "court_slots" ADD COLUMN "holiday_per_person_rate" DECIMAL(8,2);

-- Carry each court type's existing rates down to every one of its hours, so current
-- pricing is preserved exactly before the source columns are dropped.
UPDATE "court_slots" cs
SET
  "weekday_full_court_rate" = ct."weekday_full_court_rate",
  "weekday_per_person_rate" = ct."weekday_per_person_rate",
  "weekend_full_court_rate" = ct."weekend_full_court_rate",
  "weekend_per_person_rate" = ct."weekend_per_person_rate",
  "holiday_full_court_rate" = ct."holiday_full_court_rate",
  "holiday_per_person_rate" = ct."holiday_per_person_rate"
FROM "court_types" ct
WHERE cs."court_type_id" = ct."id";

-- AlterTable
ALTER TABLE "court_types" DROP COLUMN "weekday_full_court_rate";
ALTER TABLE "court_types" DROP COLUMN "weekday_per_person_rate";
ALTER TABLE "court_types" DROP COLUMN "weekend_full_court_rate";
ALTER TABLE "court_types" DROP COLUMN "weekend_per_person_rate";
ALTER TABLE "court_types" DROP COLUMN "holiday_full_court_rate";
ALTER TABLE "court_types" DROP COLUMN "holiday_per_person_rate";
