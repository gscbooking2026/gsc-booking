-- Data migration, not a schema change.
--
-- A replacement booking (modify = new booking, 2026-10-16) copied the old
-- booking's payment_method_id, so a booking paid by Credit and changed with
-- KHQR still read "Credits". applyModificationTx now records how the change
-- was paid; this fixes the replacements made before that.

-- The change's extra was paid: KHQR if any went through ABA, else Credit.
UPDATE bookings b
SET payment_method_id = (
  SELECT id FROM payment_methods
  WHERE code = CASE WHEN m.bank_due > 0 THEN 'khqr' ELSE 'credits' END
)
FROM booking_modifications m
WHERE m.new_booking_id = b.id
  AND (m.bank_due > 0 OR m.credit_applied > 0);

-- Nothing extra paid: the replacement keeps its predecessor's method. Only
-- matters for a second change after a paid first one — the statement above
-- has already fixed that first replacement.
UPDATE bookings b
SET payment_method_id = prev.payment_method_id
FROM booking_modifications m, bookings prev
WHERE m.new_booking_id = b.id
  AND prev.id = b.modified_from_id
  AND m.bank_due <= 0
  AND m.credit_applied <= 0
  AND b.payment_method_id IS DISTINCT FROM prev.payment_method_id;
