-- Add-on services (2026-11-18): extras on a booking (ball machine, racket
-- rental…), branch-scoped like coupons. booking_add_ons snapshots name, price
-- and coupon_applicable so later Settings edits never rewrite past bookings.

-- CreateTable
CREATE TABLE "add_ons" (
    "id" BIGSERIAL NOT NULL,
    "uuid" UUID NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "price" DECIMAL(8,2) NOT NULL,
    "icon" VARCHAR(255),
    "coupon_applicable" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL,
    "internal_note" TEXT,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "add_ons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "add_on_branches" (
    "id" BIGSERIAL NOT NULL,
    "add_on_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL,
    "is_active" BOOLEAN NOT NULL,
    "created_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3),

    CONSTRAINT "add_on_branches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_add_ons" (
    "id" BIGSERIAL NOT NULL,
    "booking_id" BIGINT NOT NULL,
    "add_on_id" BIGINT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "price" DECIMAL(8,2) NOT NULL,
    "quantity" SMALLINT NOT NULL,
    "amount" DECIMAL(8,2) NOT NULL,
    "coupon_applicable" BOOLEAN NOT NULL,
    "created_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3),

    CONSTRAINT "booking_add_ons_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "add_ons_uuid_key" ON "add_ons"("uuid");

-- CreateIndex
CREATE UNIQUE INDEX "add_on_branches_pair" ON "add_on_branches"("add_on_id", "branch_id");

-- CreateIndex
CREATE INDEX "booking_add_ons_booking_id_idx" ON "booking_add_ons"("booking_id");

-- AddForeignKey
ALTER TABLE "add_on_branches" ADD CONSTRAINT "add_on_branches_add_on_id_fkey" FOREIGN KEY ("add_on_id") REFERENCES "add_ons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "add_on_branches" ADD CONSTRAINT "add_on_branches_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_add_ons" ADD CONSTRAINT "booking_add_ons_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_add_ons" ADD CONSTRAINT "booking_add_ons_add_on_id_fkey" FOREIGN KEY ("add_on_id") REFERENCES "add_ons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

