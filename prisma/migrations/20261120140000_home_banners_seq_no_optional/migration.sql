-- Home banners (2026-11-20): Seq no is optional, like taxonomies.seq_no.
-- Blank banners show after the numbered ones (ORDER BY seq_no NULLS LAST, id).
ALTER TABLE "home_banners" ALTER COLUMN "seq_no" DROP NOT NULL;
ALTER TABLE "home_banners" ALTER COLUMN "seq_no" DROP DEFAULT;
