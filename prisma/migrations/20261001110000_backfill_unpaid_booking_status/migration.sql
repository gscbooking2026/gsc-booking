-- Data migration, not a schema change (bookings.status is a VARCHAR).
--
-- Staff "Pay later" bookings were written `pending` and told apart from a
-- Mini App booking waiting for ABA by created_by set + no hold expiry. They
-- now have their own status, `unpaid` (lib/core/bookings.ts
-- `isUnpaidBooking`), so `pending` only ever means an ABA hold. This moves
-- the existing ones over. Safe to re-run: it only matches rows still
-- `pending` under exactly the old staff pay-later rule.
UPDATE bookings
SET status = 'unpaid'
WHERE status = 'pending'
  AND created_by IS NOT NULL
  AND hold_expires_at IS NULL;
