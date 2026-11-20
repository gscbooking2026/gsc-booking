-- Home banners (2026-11-20): order column named seq_no, matching
-- taxonomies.seq_no. Shown in Settings › Banners as "Seq no".
ALTER TABLE "home_banners" RENAME COLUMN "sort_order" TO "seq_no";
