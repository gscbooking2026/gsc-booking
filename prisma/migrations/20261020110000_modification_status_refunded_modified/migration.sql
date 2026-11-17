-- Data migration, not a schema change (booking_modifications.status is a
-- VARCHAR).
--
-- 20261020100000 renamed every change that went through to `paid`; only a
-- pricier one is paid (user, 2026-10-20). A cheaper change, refunded to
-- credit, is `refunded`; a same-price one is `modified`. `applied` is
-- matched too, in case that migration's rows are still around. Safe to
-- re-run.
UPDATE booking_modifications
SET status = 'refunded'
WHERE status IN ('paid', 'applied') AND difference < 0;

UPDATE booking_modifications
SET status = 'modified'
WHERE status IN ('paid', 'applied') AND difference = 0;

UPDATE booking_modifications
SET status = 'paid'
WHERE status = 'applied';
