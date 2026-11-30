-- Announcements: valid from / valid to carry a time as well as a date
-- (2026-11-28). They were whole venue days (DATE); they become instants.
-- Existing rows keep their meaning: valid from = 00:00 of that day and
-- valid to = 23:59 of that day, both in venue time (UTC+7), stored as UTC.
ALTER TABLE "announcements"
  ALTER COLUMN "valid_from" TYPE TIMESTAMP(3)
    USING ("valid_from"::timestamp - interval '7 hours'),
  ALTER COLUMN "valid_to" TYPE TIMESTAMP(3)
    USING ("valid_to"::timestamp + interval '23 hours 59 minutes' - interval '7 hours');
