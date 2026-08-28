-- A court's capacity was never used: the per-person pricing that would have
-- needed it takes its head count from the booking itself, and nothing — no
-- form, no API, no report — ever read the column. Dropped rather than left
-- as a field every new court form has to decide whether to show.

-- AlterTable
ALTER TABLE "courts" DROP COLUMN "max_people";
