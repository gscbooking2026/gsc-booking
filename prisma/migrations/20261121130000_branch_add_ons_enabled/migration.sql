-- Branch add-ons switch (2026-11-21): off = the branch offers no add-ons
-- (Mini App skips the Add-ons step). On by default, so existing branches
-- keep offering theirs.
ALTER TABLE "branches" ADD COLUMN "add_ons_enabled" BOOLEAN NOT NULL DEFAULT true;
