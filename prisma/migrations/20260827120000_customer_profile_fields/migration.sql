-- AlterTable
ALTER TABLE "customers"
  ADD COLUMN "phone" VARCHAR(255),
  ADD COLUMN "email" VARCHAR(255),
  ADD COLUMN "date_of_birth" DATE,
  ADD COLUMN "gender" VARCHAR(255),
  ADD COLUMN "address" TEXT,
  ADD COLUMN "emergency_contact_name" VARCHAR(255),
  ADD COLUMN "emergency_contact_phone" VARCHAR(255),
  ADD COLUMN "note" TEXT;
