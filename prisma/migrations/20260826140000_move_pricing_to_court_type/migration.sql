-- Move pricing from being per-hour (court_slots) to being per-court-type
-- (court_types), applying uniformly to every open hour of that type. Existing
-- per-hour rates were already uniform per type in practice, so each type is
-- backfilled from any one of its priced slots before the old columns are
-- dropped.
ALTER TABLE "court_types" ADD COLUMN "full_court_rate" DECIMAL(8,2);
ALTER TABLE "court_types" ADD COLUMN "per_person_rate" DECIMAL(8,2);

UPDATE "court_types" ct
SET full_court_rate = sub.full_court_rate,
    per_person_rate = sub.per_person_rate
FROM (
  SELECT DISTINCT ON (court_type_id) court_type_id, full_court_rate, per_person_rate
  FROM court_slots
  WHERE full_court_rate IS NOT NULL OR per_person_rate IS NOT NULL
  ORDER BY court_type_id, hour
) sub
WHERE ct.id = sub.court_type_id;

ALTER TABLE "court_slots" DROP COLUMN "full_court_rate";
ALTER TABLE "court_slots" DROP COLUMN "per_person_rate";
