-- Panels (2026-10-26): `layout` changes from 'columns' | 'rows' to the number of
-- court columns the live screen shows at once (1–8). The live screen is columns
-- only now (courts across, hours down); a panel with more courts than its count
-- rotates through them a page at a time. Existing panels start at 4.

ALTER TABLE "panels" DROP CONSTRAINT "panels_layout_check";
ALTER TABLE "panels" ALTER COLUMN "layout" DROP DEFAULT;
ALTER TABLE "panels" ALTER COLUMN "layout" TYPE INTEGER USING 4;
ALTER TABLE "panels" ALTER COLUMN "layout" SET DEFAULT 4;

-- Backstop for the range the service already validates (PANEL_COLUMNS_MIN/MAX).
ALTER TABLE "panels" ADD CONSTRAINT "panels_layout_check" CHECK ("layout" BETWEEN 1 AND 8);
