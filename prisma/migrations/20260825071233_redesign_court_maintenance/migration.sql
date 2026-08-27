/*
  Warnings:

  - You are about to drop the column `block_date` on the `court_maintenances` table. All the data in the column will be lost.
  - You are about to drop the column `block_hour` on the `court_maintenances` table. All the data in the column will be lost.
  - You are about to drop the column `is_active` on the `court_maintenances` table. All the data in the column will be lost.
  - Added the required column `existing_bookings_policy` to the `court_maintenances` table without a default value. This is not possible if the table is not empty.
  - Added the required column `starts_at` to the `court_maintenances` table without a default value. This is not possible if the table is not empty.
  - Made the column `reason` on table `court_maintenances` required. This step will fail if there are existing NULL values in that column.

*/
-- DropIndex
DROP INDEX "court_block_slot";

-- AlterTable
ALTER TABLE "court_maintenances" DROP COLUMN "block_date",
DROP COLUMN "block_hour",
DROP COLUMN "is_active",
ADD COLUMN     "ends_at" DATE,
ADD COLUMN     "existing_bookings_policy" VARCHAR(255) NOT NULL,
ADD COLUMN     "resolved_at" TIMESTAMP(3),
ADD COLUMN     "starts_at" DATE NOT NULL,
ALTER COLUMN "reason" SET NOT NULL;
