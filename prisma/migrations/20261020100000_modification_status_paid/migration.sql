-- Data migration, not a schema change (booking_modifications.status is a
-- VARCHAR).
--
-- A change that went through is now `paid` instead of `applied` (user,
-- 2026-10-20) — every one of them, whether it cost more, the same or less.
-- The admin's Modify history lists only `paid` rows. Safe to re-run.
UPDATE booking_modifications
SET status = 'paid'
WHERE status = 'applied';
