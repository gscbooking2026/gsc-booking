-- The customer's cancel reason, split in two (2026-10-05), replacing the
-- single `external_note`:
--   cancel_reason — the option picked in the Mini App's cancel sheet
--                   (lib/cancel-reasons.ts);
--   cancel_note   — what the customer typed in the note box, if anything.
ALTER TABLE "bookings" ADD COLUMN "cancel_reason" VARCHAR(255);
ALTER TABLE "bookings" ADD COLUMN "cancel_note" TEXT;

-- Carry over what `external_note` already held: "Other: <words>" becomes
-- reason "Other" with the words as the note; a fixed choice is the reason.
UPDATE "bookings"
SET "cancel_reason" = 'Other',
    "cancel_note" = NULLIF(BTRIM(SUBSTRING("external_note" FROM 8)), '')
WHERE "external_note" LIKE 'Other: %';

UPDATE "bookings"
SET "cancel_reason" = "external_note"
WHERE "external_note" IS NOT NULL
  AND "external_note" NOT LIKE 'Other: %';

ALTER TABLE "bookings" DROP COLUMN "external_note";
