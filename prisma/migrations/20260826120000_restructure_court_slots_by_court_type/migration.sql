-- Move slot pricing from being owned by a Court to being owned by a CourtType, so
-- every court of a given type shares the same 24 hourly open/closed rows and
-- pricing instead of configuring its own slots. Also drops the now-unused
-- dated-rule / day-of-week / priority-stacking columns, since a court type has
-- exactly one row per hour (enforced by court_slots_type_hour) and no more UI
-- creates variants. Sample court_slots/booking_slots data was wiped via
-- `pnpm run db:reset:sample` before this migration — run `db:seed:sample` after.
-- The double-booking guard on booking_slots moves from (court_slot_id, slot_date)
-- to (court_id, slot_date, hour), since court_slot rows are now shared across
-- every court of a type.

-- DropForeignKey
ALTER TABLE "court_slots" DROP CONSTRAINT "court_slots_branch_id_fkey";

-- DropForeignKey
ALTER TABLE "court_slots" DROP CONSTRAINT "court_slots_court_id_fkey";

-- DropIndex
DROP INDEX "booking_slots_slot";

-- DropIndex
DROP INDEX "court_slots_lookup";

-- AlterTable
ALTER TABLE "court_slots" DROP COLUMN "branch_id",
DROP COLUMN "court_id",
DROP COLUMN "date_from",
DROP COLUMN "date_to",
DROP COLUMN "day_of_week",
DROP COLUMN "label",
DROP COLUMN "priority",
DROP COLUMN "scope",
ADD COLUMN     "court_type_id" BIGINT NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "booking_slots_slot" ON "booking_slots"("court_id", "slot_date", "hour");

-- CreateIndex
CREATE UNIQUE INDEX "court_slots_type_hour" ON "court_slots"("court_type_id", "hour");

-- AddForeignKey
ALTER TABLE "court_slots" ADD CONSTRAINT "court_slots_court_type_id_fkey" FOREIGN KEY ("court_type_id") REFERENCES "court_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

