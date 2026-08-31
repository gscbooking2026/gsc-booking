-- CreateTable
CREATE TABLE "court_slot_blocks" (
    "id" BIGSERIAL NOT NULL,
    "uuid" UUID NOT NULL,
    "court_id" BIGINT NOT NULL,
    "slot_date" DATE NOT NULL,
    "hour" TIME NOT NULL,
    "reason" VARCHAR(255),
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "court_slot_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "court_slot_blocks_uuid_key" ON "court_slot_blocks"("uuid");

-- CreateIndex
CREATE UNIQUE INDEX "court_slot_blocks_slot" ON "court_slot_blocks"("court_id", "slot_date", "hour");

-- AddForeignKey
ALTER TABLE "court_slot_blocks" ADD CONSTRAINT "court_slot_blocks_court_id_fkey" FOREIGN KEY ("court_id") REFERENCES "courts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
