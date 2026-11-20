-- Branch banner (2026-11-20): { name, url } of a file in the public Supabase
-- Storage bucket `branches`. IF NOT EXISTS: the dev database already has the
-- column (added outside migrations on 2026-10-14).
ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "banner" JSONB;
