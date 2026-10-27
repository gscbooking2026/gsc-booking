-- Panels (2026-10-26): `layout` holds the number of court columns, so it's named
-- `columns` now. The check (columns >= 1) follows the renamed column.

ALTER TABLE "panels" RENAME COLUMN "layout" TO "columns";
ALTER TABLE "panels" RENAME CONSTRAINT "panels_layout_check" TO "panels_columns_check";
