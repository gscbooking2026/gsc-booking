# Home Banners Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff manage Home hero photos in Admin › Settings › Banners; the Mini App Home hero rotates the active ones.

**Architecture:** New `home_banners` table; images in the public `banners` bucket via the same signed-upload flow as branch banners (helpers made bucket-aware); Home header slideshow ported from commit `0c504d6`, fed by `GET /api/customer/banners`.

**Tech Stack:** Next.js 16, Prisma 6, Supabase Storage, zod 4, SWR, vitest.

**Spec:** `docs/superpowers/specs/2026-11-20-home-banners-design.md`

## Global Constraints
- Bucket `banners`, folder `home/`; branch banners stay bucket `branches`, folder `banner/`. 5 MB; jpeg/png/webp.
- Permission `settings.manage` on every admin route.
- Order: `seqNo` asc, then `id` asc. Customer sees `isActive && deletedAt == null` only.
- Slideshow: 5000 ms crossfade, swipe ≥ 40 px, dots when 2+, swipe/dot restarts timer, no auto-advance with reduced motion; `/brand/photo-exterior-night.jpg` always underneath.
- No commits. Tell the user to restart `pnpm dev`.

## Review Focus
1. Branch banner upload still works after the helpers become bucket-aware (existing branch-images tests keep passing, rewritten against the new API).
2. Banner image URL from another bucket (e.g. a `branches` URL) posted to banners → 400. Test in Task 1.
3. Soft-deleting a banner keeps its file; replacing the image on save deletes the old one. Test in Task 2 (`staleImagePath`).
4. Banner count shrinks (2 → 1) while the slide index is 1 → Home must not show a blank hero. Clamp in Task 4.
5. Zero active banners → fallback photo, no dots, no timer. Task 4.

---

### Task 1: Bucket-aware image helpers

**Files:** Rename `lib/branch-images.ts` → `lib/storage-images.ts` (+ test); update imports in branch code (`lib/core/branches.ts`, `lib/core/customer-venue.ts`, `lib/core/branch-image-storage.ts` → `lib/core/image-storage.ts`, upload route, `branch-banner-field.tsx` → `app/admin/(dashboard)/_components/image-upload-field.tsx`, `branches-client.tsx`).

**Produces:**
- `type ImageTarget = { bucket: string; folder: string }`; `BRANCH_BANNER_TARGET = { bucket: "branches", folder: "banner" }`, `HOME_BANNER_TARGET = { bucket: "banners", folder: "home" }`
- `checkImage(file)`, `imagePath(target, contentType, id?)`, `imagePublicUrl(bucket, path)`, `imagePathFromUrl(bucket, url)`, `imageSchema(bucket)`, `readStoredImage(value)`, `staleImagePath(bucket, before, after)`; `type StoredImage = { name; url }`
- server: `createImageUpload(target, contentType)`, `removeImages(bucket, paths)`
- client: `ImageUploadField({ label, uploadUrl, bucket, image, setImage, onPendingChange, required? })`

- [ ] Rewrite the branch-images tests against the new names (+ `imageSchema("banners")` rejects a `branches` URL); run → FAIL; implement; run → PASS.
- [ ] Switch branch code to the new modules; `tsc` clean; branch tests pass.

### Task 2: DB + core + admin API

**Files:** `prisma/schema.prisma` (`HomeBanner`), migration `20261120120000_home_banners`, `lib/core/home-banners.ts` (+ test), `app/api/admin/banners/route.ts`, `[id]/route.ts`, `[id]/restore/route.ts`, `uploads/route.ts`.

**Produces:** `homeBannerInputSchema { image: imageSchema("banners"), seqNo: int ≥ 0, isActive?: bool }`; `listHomeBanners()`, `listDeletedHomeBanners()`, `listLiveHomeBanners()`, `countHomeBanners()`, `createHomeBanner(input, by)`, `updateHomeBanner(id, input, by)` (deletes stale file after save), `deleteHomeBanner(id)`, `restoreHomeBanner(id)`. Admin GET returns `{ homeBanners }` (`?deleted=true` for the deleted list).

- [ ] Test `homeBannerInputSchema` (missing image → fail; negative order → fail) and `listLiveHomeBanners` where/orderBy (mock prisma); FAIL → implement → PASS.
- [ ] `prisma migrate dev --name home_banners --create-only` → review SQL → `migrate deploy` + `generate`.

### Task 3: Settings › Banners page

**Files:** `app/admin/(dashboard)/settings/banners/page.tsx`, `banners-client.tsx`; Settings index card (Content group, icon `Images`, "Photos shown at the top of the customer home screen", `countHomeBanners`).

- [ ] Table: ID, Image (thumbnail 64×36 + file name), Order, Active badge, Created By, Updated By, view/edit buttons. Drawer: Image (required), Order (number), Active switch; Save disabled while uploading / no image. Deleted chip → `DeletedItemsPanel`. View dialog shows image.
- [ ] `tsc` + lint clean.

### Task 4: Mini App Home slideshow

**Files:** `app/api/customer/banners/route.ts`, `app/(mini-app)/_lib/home-slides.ts` (+ test: `stepSlide`), `use-prefers-reduced-motion.ts`, `_components/home-header.tsx`, `home-client.tsx`, `_lib/types.ts` (`CustomerHomeBanner { id; url }`), `next.config.ts`.

- [ ] Test `stepSlide` wrap both ways + count 0; FAIL → implement → PASS.
- [ ] Port slideshow; `HomeHeader` gets `bannerUrls: string[]`; clamp `slide` to `count`.
- [ ] Full `tsc`, lint, vitest; real-DB check of `listLiveHomeBanners` and a signed upload into `banners/home/` (delete after).
