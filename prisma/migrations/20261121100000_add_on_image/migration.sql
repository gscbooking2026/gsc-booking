-- Add-on image (2026-11-21): { name, url } of a file in the public Supabase
-- Storage bucket `add-ons`. Optional; shown on the Mini App Add-ons step.
ALTER TABLE "add_ons" ADD COLUMN "image" JSONB;
