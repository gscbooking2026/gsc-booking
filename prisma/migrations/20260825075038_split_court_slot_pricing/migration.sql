-- Split court_slots.pricing_mode + hourly_rate into two independent, nullable rate
-- columns so a single slot rule can support full-court pricing, per-person pricing,
-- or both. Existing rows are migrated into whichever column matches their old mode.
ALTER TABLE "court_slots" ADD COLUMN "full_court_rate" DECIMAL(8,2);
ALTER TABLE "court_slots" ADD COLUMN "per_person_rate" DECIMAL(8,2);

UPDATE "court_slots" SET "full_court_rate" = "hourly_rate" WHERE "pricing_mode" = 'full_court';
UPDATE "court_slots" SET "per_person_rate" = "hourly_rate" WHERE "pricing_mode" = 'per_person';

ALTER TABLE "court_slots" DROP COLUMN "hourly_rate";
ALTER TABLE "court_slots" DROP COLUMN "pricing_mode";
