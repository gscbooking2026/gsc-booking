-- Panels (2026-10-26): the column count has no upper limit any more — only at
-- least 1 (PANEL_COLUMNS_MIN), so the live screen always has a column to draw.

ALTER TABLE "panels" DROP CONSTRAINT "panels_layout_check";
ALTER TABLE "panels" ADD CONSTRAINT "panels_layout_check" CHECK ("layout" >= 1);
