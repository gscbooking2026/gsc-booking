-- Data migration, not a schema change.
--
-- Mini App bookings were written with payment_method_id NULL, so the admin
-- Edit Booking drawer opened a KHQR-paid booking with neither Cash nor KHQR
-- selected. createCustomerBooking now records the method from the payment
-- waterfall (lib/core/bookings.ts `recordMethodFromWaterfall`); this fills in
-- the bookings made before that change.
--
-- Mini App bookings are the ones with created_by NULL (staff walk-ins always
-- carry the staff user). Only rows still NULL are touched, so it is safe to
-- re-run and never overwrites a method staff recorded.

-- Any ABA payment against the booking: the bank covered some or all of it.
UPDATE bookings b
SET payment_method_id = (SELECT id FROM payment_methods WHERE code = 'khqr')
WHERE b.payment_method_id IS NULL
  AND b.created_by IS NULL
  AND EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id);

-- No ABA payment at all: credits paid the whole booking.
UPDATE bookings b
SET payment_method_id = (SELECT id FROM payment_methods WHERE code = 'credits')
WHERE b.payment_method_id IS NULL
  AND b.created_by IS NULL
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id)
  AND EXISTS (SELECT 1 FROM credit_history_logs c WHERE c.booking_id = b.id);
