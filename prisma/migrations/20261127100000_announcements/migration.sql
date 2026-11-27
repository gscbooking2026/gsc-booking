-- Announcements (2026-11-27): Settings › News & Updates becomes Settings ›
-- Announcements. `news_banners` is reshaped in place — existing rows are kept.
-- Hand-written: apply with `prisma migrate deploy`.

-- 1. Rename the table and what is named after it.
ALTER TABLE "news_banners" RENAME TO "announcements";
ALTER TABLE "announcements" RENAME CONSTRAINT "news_banners_pkey" TO "announcements_pkey";
ALTER INDEX "news_banners_uuid_key" RENAME TO "announcements_uuid_key";
ALTER SEQUENCE "news_banners_id_seq" RENAME TO "announcements_id_seq";

-- 2. English + Khmer text, banner photo, valid days, order.
ALTER TABLE "announcements" RENAME COLUMN "title" TO "title_en";
ALTER TABLE "announcements" RENAME COLUMN "body" TO "description_en";
ALTER TABLE "announcements"
  ADD COLUMN "title_km" VARCHAR(255),
  ADD COLUMN "description_km" TEXT,
  ADD COLUMN "banner" JSONB,
  ADD COLUMN "valid_from" DATE,
  ADD COLUMN "valid_to" DATE,
  ADD COLUMN "seq_no" INTEGER;

-- 3. The old body was plain text; descriptions are HTML now. Escape it
--    (& first), keep its line breaks, and wrap it in a paragraph.
UPDATE "announcements"
SET "description_en" = CASE
  WHEN "description_en" IS NULL OR btrim("description_en", E' \t\r\n') = '' THEN NULL
  ELSE '<p>' || replace(
         replace(
           replace(
             replace(replace(btrim("description_en", E' \t\r\n'), '&', '&amp;'), '<', '&lt;'),
             '>', '&gt;'),
           E'\r\n', '<br />'),
         E'\n', '<br />') || '</p>'
END;

-- 4. An announcement needs a banner photo to show on Home and none of the old
--    rows has one, so they all start Off until staff add a photo.
UPDATE "announcements" SET "is_active" = false;
ALTER TABLE "announcements" ALTER COLUMN "is_active" SET DEFAULT true;

-- 5. Draft/Live, colour style and branch are gone: Active plus the valid days
--    do that job, and Home isn't tied to one branch.
ALTER TABLE "announcements" DROP CONSTRAINT IF EXISTS "news_banners_branch_id_fkey";
ALTER TABLE "announcements"
  DROP COLUMN "is_live",
  DROP COLUMN "color_style",
  DROP COLUMN "branch_id";
