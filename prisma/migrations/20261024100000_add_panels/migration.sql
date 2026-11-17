-- Panels (2026-10-24): each panels row is one live display, showing an ordered
-- set of one branch's courts at /admin/panel/{id}/live. Display-only config —
-- purely additive, no existing table or row changes, and no seed (admins create
-- panels; /admin/live-courts doesn't use them). See docs/live-courts-panels/PLAN.md.

-- CreateTable
CREATE TABLE "panels" (
    "id" BIGSERIAL NOT NULL,
    "uuid" UUID NOT NULL,
    "branch_id" BIGINT NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "layout" VARCHAR(16) NOT NULL DEFAULT 'columns',
    "seq_no" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "panels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "panel_courts" (
    "id" BIGSERIAL NOT NULL,
    "panel_id" BIGINT NOT NULL,
    "court_id" BIGINT NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "panel_courts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "panels_uuid_key" ON "panels"("uuid");

-- CreateIndex
CREATE INDEX "panels_branch_id_idx" ON "panels"("branch_id");

-- CreateIndex
CREATE INDEX "panel_courts_court_id_idx" ON "panel_courts"("court_id");

-- CreateIndex
CREATE UNIQUE INDEX "panel_courts_pair" ON "panel_courts"("panel_id", "court_id");

-- CreateIndex
CREATE UNIQUE INDEX "panel_courts_position" ON "panel_courts"("panel_id", "position");

-- AddForeignKey
ALTER TABLE "panels" ADD CONSTRAINT "panels_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "panel_courts" ADD CONSTRAINT "panel_courts_panel_id_fkey" FOREIGN KEY ("panel_id") REFERENCES "panels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "panel_courts" ADD CONSTRAINT "panel_courts_court_id_fkey" FOREIGN KEY ("court_id") REFERENCES "courts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Backstops for rules the service already validates. Prisma doesn't model CHECKs,
-- so they live only here (and cause no schema drift).
ALTER TABLE "panels" ADD CONSTRAINT "panels_layout_check" CHECK ("layout" IN ('columns', 'rows'));
ALTER TABLE "panels" ADD CONSTRAINT "panels_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 40);
ALTER TABLE "panel_courts" ADD CONSTRAINT "panel_courts_position_check" CHECK ("position" >= 0);
