# Branch Banner Upload Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins upload one banner image per branch in Settings › Branches (Add + Edit); Mini App Home branch cards show it.

**Architecture:** Port the banner half of commit `0c504d6` (`feature/add-source-booking-in-taxonomies`). Browser gets a signed upload URL from our API and uploads straight to the public Supabase bucket `branches`; `branches.banner` jsonb stores `{ name, url }`. Home falls back to the existing stock photos.

**Tech Stack:** Next.js 16, Prisma 6 (Postgres/Supabase), @supabase/supabase-js storage, zod 4, SWR, vitest.

**Spec:** `docs/superpowers/specs/2026-11-20-branch-banner-upload-design.md`

## Global Constraints
- Bucket `branches`, public, `fileSizeLimit` 5 MB (`5 * 1024 * 1024`), types `image/jpeg`→jpg, `image/png`→png, `image/webp`→webp.
- Stored path: `banner/<uuid>.<ext>`. DB column: `branches.banner JSONB NULL`, shape `{ name: string, url: string }`.
- Upload route needs `settings.manage`.
- Copy: "Use a JPG, PNG or WebP image." / "That file is empty." / "Images must be 5 MB or smaller." / "JPG, PNG or WebP, max 5 MB."
- **No commits** (user rule) — leave everything uncommitted. Tell the user to restart `pnpm dev` after the Prisma change.
- No photos gallery, no Home slideshow, no `banners` bucket.

## Review Focus
1. Upload finishes after staff closed the drawer and opened another branch → result is dropped (else saving deletes that branch's real banner). Test in Task 3.
2. Edit saved with the banner unchanged → old file is NOT deleted. Test in Task 1 (`staleBannerPath`).
3. Request posts a banner URL outside our bucket → 400 "Images must be uploaded here." Test in Task 1 (`branchImageSchema`).
4. Malformed stored `banner` jsonb → reads as `null`, Home shows stock photo, nothing crashes. Test in Task 1 (`readBranchBanner`).
5. Save clicked while an upload is running → Save disabled, label "Uploading…". Manual check in Task 3.

---

### Task 1: Banner helpers (pure, shared)

**Files:**
- Create: `lib/branch-images.ts`
- Test: `lib/branch-images.test.ts`

**Interfaces:**
- Produces:
  - `BRANCH_IMAGE_BUCKET = "branches"`, `BRANCH_IMAGE_MAX_BYTES`, `BRANCH_IMAGE_TYPES: Record<string,string>`
  - `type BranchImage = { name: string; url: string }`
  - `checkBranchImage(file: { contentType: string; size: number }): string | null`
  - `branchImagePath(contentType: string, id?: string): string` → `banner/<id>.<ext>`
  - `branchImagePublicUrl(path: string): string` → `${NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/branches/${path}`
  - `branchImagePathFromUrl(url: string): string | null`
  - `branchImageSchema` (zod object; url must resolve via `branchImagePathFromUrl`)
  - `readBranchBanner(value: unknown): BranchImage | null`
  - `staleBannerPath(before: BranchImage | null, after: BranchImage | null | undefined): string | null`

- [ ] **Step 1: Write failing tests** (set `process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co"` in `beforeEach`)
  - `checkBranchImage({contentType:"image/gif",size:10})` → `"Use a JPG, PNG or WebP image."`; size 0 → `"That file is empty."`; `5*1024*1024+1` → `"Images must be 5 MB or smaller."`; `image/png` 1000 → `null`
  - `branchImagePath("image/webp","abc")` → `"banner/abc.webp"`
  - `branchImagePathFromUrl(branchImagePublicUrl("banner/a.jpg"))` → `"banner/a.jpg"`; `"https://evil.com/banner/a.jpg"` → `null`; bare prefix → `null`
  - `branchImageSchema.safeParse({name:"a.jpg",url:"https://evil.com/a.jpg"}).success` → `false`
  - `readBranchBanner({name:"a",url:"u"})` → `{name:"a",url:"u"}`; `readBranchBanner("junk")`, `readBranchBanner(null)` → `null`
  - `staleBannerPath(A, undefined)` → `null`; `staleBannerPath(A, A)` → `null`; `staleBannerPath(A, null)` → A's path; `staleBannerPath(A, B)` → A's path; `staleBannerPath(null, B)` → `null`; before URL outside bucket → `null`

- [ ] **Step 2: Run** `pnpm vitest run lib/branch-images.test.ts` — Expected: FAIL (module not found)
- [ ] **Step 3: Implement** `lib/branch-images.ts` — port from `git show 0c504d6:lib/branch-images.ts`, drop `photos`/`kind`, replace `readBranchImages`/`unreferencedImagePaths` with the two banner functions above. No server-only imports (used by client).
- [ ] **Step 4: Run** same command — Expected: PASS

---

### Task 2: DB column, storage, upload API, save logic

**Files:**
- Modify: `prisma/schema.prisma` (model Branch: `banner Json?` after `internalNote`)
- Create: `prisma/migrations/20261120100000_branch_banner/migration.sql` → `ALTER TABLE "branches" ADD COLUMN "banner" JSONB;`
- Create: `lib/core/branch-image-storage.ts`
- Create: `app/api/admin/branches/uploads/route.ts`
- Modify: `lib/core/branches.ts` (schema, `toData`, `updateBranch`)


**Interfaces:**
- Consumes: Task 1 exports.
- Produces:
  - `createBranchImageUpload(contentType: string): Promise<{ path: string; token: string; publicUrl: string }>` (server-only)
  - `removeBranchImages(paths: string[]): Promise<void>` (never throws)
  - `POST /api/admin/branches/uploads` body `{ contentType: string, size: number }` → 200 `{ path, token, publicUrl }` | 400 `{ error }` | 502
  - `branchInputSchema.banner: branchImageSchema.nullable().optional()` — missing = keep, `null` = remove (`Prisma.DbNull`)
  - Admin `GET /api/admin/branches` rows now include `banner` (Prisma returns it automatically).

- [ ] **Step 1:** Edit schema; migration SQL uses `ADD COLUMN IF NOT EXISTS` (dev DB already has `banner`, `photos`, values and the `branches` bucket — added outside migrations). Run `pnpm prisma migrate deploy` + `pnpm prisma generate`.
- [ ] **Step 2:** Port storage file, upload route, and `branches.ts` changes from `0c504d6` (banner only). `updateBranch`: read `before.banner`, update, then `staleBannerPath(readBranchBanner(before.banner), input.banner)` → `removeBranchImages([path])`.
- [ ] **Step 3:** No seed / bucket work (bucket exists on dev; user handles prod).
- [ ] **Step 4:** Run `pnpm tsc --noEmit` and `pnpm vitest run` — Expected: no errors, all pass.

---

### Task 3: Admin drawer field + view dialog

**Files:**
- Create: `app/admin/(dashboard)/settings/branches/drawer-session.ts` + `drawer-session.test.ts` (port verbatim from `0c504d6`)
- Create: `app/admin/(dashboard)/settings/branches/branch-banner-field.tsx`
- Modify: `app/admin/(dashboard)/settings/branches/branches-client.tsx`

**Interfaces:**
- Consumes: Task 1 helpers; Task 2 upload route.
- Produces: `BranchBannerField({ banner, setBanner, onPendingChange }: { banner: BranchImage | null; setBanner: (b: BranchImage | null) => void; onPendingChange: (delta: number) => void })`

- [ ] **Step 1:** Port drawer-session test; run `pnpm vitest run "app/admin/(dashboard)/settings/branches"` — FAIL, then port file — PASS.
- [ ] **Step 2:** Write `branch-banner-field.tsx` = banner half of old `branch-images-field.tsx` (upload via signed URL → `uploadToSignedUrl`; preview `h-32`; Replace / Remove bordered buttons; empty state "Upload banner" + hint).
- [ ] **Step 3:** Wire into `branches-client.tsx` per the `0c504d6` diff: `banner` on `Branch` type + `EMPTY_FORM`, open/edit set it, field placed before Internal Note, `pendingUploads` + drawer-session guard, Save disabled + "Uploading…", view dialog "Banner" field (section "Images", no Photos row). POST/PATCH body sends `banner`.
- [ ] **Step 4:** `pnpm tsc --noEmit` clean; browser: Add Branch → upload → Save → reopen Edit shows banner; Replace then Save → old file gone from bucket; Save disabled while uploading.

---

### Task 4: Mini App Home shows the banner

**Files:**
- Modify: `lib/core/customer-venue.ts` (`getCustomerBranches`: `bannerUrl: readBranchBanner(branch.banner)?.url ?? null`)
- Modify: `app/(mini-app)/_lib/types.ts` (`CustomerBranch.bannerUrl: string | null`)
- Modify: `app/(mini-app)/home-client.tsx:101` (`src={branch.bannerUrl ?? BRANCH_PHOTOS[index % BRANCH_PHOTOS.length]}`)
- Modify: `next.config.ts` (`images.remotePatterns` for `https://<supabase host>/storage/v1/object/public/branches/**`, inside `nextConfig`, Sentry wrapper unchanged)

- [ ] **Step 1:** Make the edits.
- [ ] **Step 2:** `pnpm tsc --noEmit`, `pnpm lint`, `pnpm vitest run` — all clean.
- [ ] **Step 3:** Browser: Mini App Home — branch with banner shows it; branch without shows stock photo.
