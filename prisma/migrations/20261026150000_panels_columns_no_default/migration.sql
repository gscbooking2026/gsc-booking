-- Panels (2026-10-26): `columns` has no default — every panel is created with
-- its column count set explicitly (the API requires it).

ALTER TABLE "panels" ALTER COLUMN "columns" DROP DEFAULT;
