-- Panels (2026-10-26): drop seq_no. Nothing reorders panels, so the list is in
-- id order (creation order) — what seq_no always matched.

ALTER TABLE "panels" DROP COLUMN "seq_no";
