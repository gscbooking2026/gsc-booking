-- A note that comes FROM the customer, beside `internal_note` (staff-only).
-- First use (2026-10-02): the reason picked in the Mini App's cancel sheet —
-- one of its fixed choices, or "Other: <their words>".
--
-- Nullable with no backfill: no booking cancelled before this carried a
-- reason, and inventing one would invent history. TEXT, the same as
-- `internal_note`.
ALTER TABLE "bookings" ADD COLUMN "external_note" TEXT;
