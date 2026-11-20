# Branch banner upload — design (2026-11-20)

## Why
Mini App Home already lists branches as cards, but every card shows one of two
stock photos hard-coded in `home-client.tsx` (`BRANCH_PHOTOS`). Admins need to
upload a real image per branch when they create (or edit) a branch, and Home
should show it.

## Goals
- Settings › Branches drawer (Add and Edit) gets one **Banner** image field:
  upload, replace, remove.
- Mini App Home branch card shows the branch banner; no banner → existing stock
  photo fallback.
- The branch view dialog shows the banner.

## Non-goals
- No photo gallery (the Oct 14 "photos" part is left out — nothing shows it).
- No Home top slideshow / `banners` bucket.
- No cropping/resizing; no tap action on the Home card.

## Approaches
- **A. Port the Oct 14 banner code (chosen).** Built on
  `feature/add-source-booking-in-taxonomies` (commit `0c504d6`), never merged.
  Browser asks our API for a one-time signed upload URL, uploads straight to a
  public Supabase Storage bucket; the branch row stores `{ name, url }`.
  Avoids Vercel's 4.5 MB request body limit; code already written and reviewed once.
- B. Upload through our own API route. Less code, but big phone photos hit the
  4.5 MB limit and it duplicates work that exists. Rejected.

## Design (banner only, ported from 0c504d6)
- **DB:** `branches.banner jsonb NULL` (`{ name, url }`) already exists on dev (added outside
  migrations). Add it to schema + an `ADD COLUMN IF NOT EXISTS` migration for prod.
- **Storage:** public bucket `branches` (already exists on dev with values), 5 MB, jpeg/png/webp. Files at
  `banner/<uuid>.<ext>`. No seed or bucket work.
- **`lib/branch-images.ts`:** limits, path/URL helpers, `branchImageSchema`
  (URL must be inside our bucket), `readBranchBanner`, stale-path helper.
- **`lib/core/branch-image-storage.ts`:** `createBranchImageUpload` (signed URL),
  `removeBranchImages` (never throws).
- **`POST /api/admin/branches/uploads`** (`settings.manage`): checks type/size,
  returns `{ path, token, publicUrl }`.
- **`lib/core/branches.ts`:** schema accepts optional `banner` (null = remove,
  missing = keep). `updateBranch` saves first, then deletes the old file if the
  banner changed.
- **Admin drawer:** `BranchBannerField` — "Upload banner" button → preview with
  Replace / Remove. Save is disabled while uploading ("Uploading…"). A
  drawer-session guard drops an upload that finishes after the drawer was
  reopened for another branch (otherwise saving could delete that branch's real
  banner).
- **Mini App:** `getCustomerBranches` adds `bannerUrl`; `CustomerBranch` type
  gets `bannerUrl: string | null`; card `src={branch.bannerUrl ?? BRANCH_PHOTOS[...]}`.
- **next.config.ts:** `images.remotePatterns` for
  `<supabase host>/storage/v1/object/public/branches/**` (kept inside the
  Sentry wrapper).

## Constraints
- Code left uncommitted for the user to review.
- After the Prisma change, `pnpm dev` must be restarted.
- Deploy: migration runs in `build`; the `branches` bucket must exist on the
  prod Supabase project before go-live (run the seed bucket block there).

## Left to the builder
- Exact copy/labels; tests for the pure helpers in `lib/branch-images.ts` and
  the drawer session (ported from the old branch).
