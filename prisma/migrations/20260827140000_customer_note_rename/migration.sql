-- The customer profile migration shipped this column as "note" and was applied
-- before the staff-note convention settled on "internal_note" everywhere. Rename
-- it to match, guarded so a database that never saw the "note" version is a no-op.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'customers' AND column_name = 'note'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'customers' AND column_name = 'internal_note'
  ) THEN
    ALTER TABLE "customers" RENAME COLUMN "note" TO "internal_note";
  END IF;
END $$;
