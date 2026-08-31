-- Court Maintenance was a settings screen for taking a whole court offline across a
-- date range. It has been removed: the only maintenance staff actually use is the
-- per-hour block on the Live Courts board, which is `court_slot_blocks` and is
-- untouched by this migration.
--
-- Nothing read this table outside the screen that is gone, so no data is migrated
-- into court_slot_blocks — a window is a date range plus a bookings policy and has
-- no single-hour equivalent to move it to.

-- DropTable
DROP TABLE "court_maintenances";
