-- Court type slots no longer enforce a per-person minimum headcount; the admin
-- UI dropped the field and booking creation no longer reads it.
ALTER TABLE "court_slots" DROP COLUMN "min_people";
