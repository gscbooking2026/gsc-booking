-- Announcements: an optional video (2026-11-27). { name, url } of an MP4 in
-- the `announcements` bucket, folder `videos/`. When set, it plays in place
-- of the banner photo when a customer opens the announcement.
ALTER TABLE "announcements" ADD COLUMN "video" JSONB;
