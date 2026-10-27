-- Booking modification and payment allocations are removed for go-live
-- (2026-10-22). A split payment (part credit) is now read from the credit
-- ledger (credit_history_logs debits) plus bookings.payment_method_id, which
-- names the method of the non-credit rest.

-- 1. Split bookings: the method of the rest moves off the allocation onto the
-- booking (it used to say `credits` for any split).
UPDATE bookings b
SET payment_method_id = a.payment_method_id
FROM booking_payment_allocations a
JOIN payment_methods pm ON pm.id = a.payment_method_id
WHERE a.booking_id = b.id
  AND a.is_active
  AND a.status = 'confirmed'
  AND pm.code NOT IN ('credits', 'carried');

-- A Pay later split has no method for the rest until Mark as Paid.
UPDATE bookings b
SET payment_method_id = NULL
FROM payment_methods pm
WHERE pm.id = b.payment_method_id
  AND pm.code = 'credits'
  AND b.status = 'unpaid';

-- 2. Modify chains shared one number. The replaced (cancelled) rows get a
-- suffix so `no` can be unique again; the current booking keeps its number.
UPDATE bookings
SET no = no || '-' || modification_count
WHERE id IN (SELECT modified_from_id FROM bookings WHERE modified_from_id IS NOT NULL);

-- 3. Drop the tables.
DROP TABLE "booking_modifications";
DROP TABLE "booking_payment_allocations";

-- 4. Drop the chain columns and bring back the unique booking number.
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_modified_from_id_fkey";
DROP INDEX "bookings_no_modification_count_key";
DROP INDEX "bookings_modified_from_id_key";
ALTER TABLE "bookings" DROP COLUMN "modified_from_id",
DROP COLUMN "modification_count";
CREATE UNIQUE INDEX "bookings_no_key" ON "bookings"("no");

-- 5. The `carried` method only ever named an allocation.
DELETE FROM payment_methods pm
WHERE pm.code = 'carried'
  AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.payment_method_id = pm.id)
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.payment_method_id = pm.id);
