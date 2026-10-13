-- Data migration, not a schema change (bookings.status is a VARCHAR).
--
-- A Mini App ABA hold that lapses or is abandoned now leaves its booking
-- `failed` instead of `expired` (lib/core/payments.ts `expireBookingHoldTx`).
-- Nothing else ever wrote a booking `expired`, so this moves every existing
-- one over. Payments are untouched: `payments.status = 'expired'` stays
-- claimable so a late ABA payment is still credited. Safe to re-run.
UPDATE bookings
SET status = 'failed'
WHERE status = 'expired';
