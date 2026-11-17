-- Modify booking v2: a replaced (`modified`) row gives up its slots, so it
-- keeps the session it held here for the version history and change notice.

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN "previous_session" JSONB;
