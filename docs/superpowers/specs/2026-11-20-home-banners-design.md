# Home banners — design (2026-11-20)

## Why
Mini App Home's top hero shows one fixed photo (`/brand/photo-exterior-night.jpg`).
Staff want to manage the photos shown there themselves: Admin › Settings ›
Banners, displayed on Home. Photos only for now (no text, no tap action).

## Goals
- Settings › Banners: list, add, edit, delete (soft) + restore. Each banner =
  one image, an order number, Active on/off.
- Home hero rotates the active banners in order: crossfade every 5 s, swipe,
  dots. No active banner → today's fixed photo.

## Non-goals
- No title/caption/link/tap action, no per-branch banners, no scheduling.
- No change to News & Updates.

## Approaches
- **A. Banners rotate in the top hero (chosen).** Replaces the fixed hero
  photo; ports the Oct 14 slideshow (commit `0c504d6`) and feeds it from the DB.
  No layout change; text sits on the photo under the existing dark overlay.
- B. Separate swipeable card strip below the balance card. Photos show clean,
  but pushes "Choose branch" / "Your upcoming" down and is more new UI. Not chosen.

## Design
- **DB:** new model `HomeBanner` → table `home_banners`: `id`, `uuid`,
  `image jsonb NOT NULL` (`{ name, url }`), `seq_no int NOT NULL DEFAULT 0`,
  `is_active bool NOT NULL DEFAULT true`, `created_by`, `updated_by`,
  `created_at`, `updated_at`, `deleted_at`. Order: `seq_no` asc, then `id` asc.
- **Storage:** existing public bucket `banners` (dev: public, 5 MB,
  jpeg/png/webp). New files at `home/<uuid>.<ext>`. The 2 old files at the
  bucket root are not imported (no rows → fallback photo).
- **Shared upload code (my call):** `lib/branch-images.ts` becomes
  bucket-aware (`lib/storage-images.ts`: bucket + folder per use), the upload
  field becomes a shared admin `ImageUploadField`, and storage helpers take the
  bucket. Branch banner keeps working exactly as now.
- **Admin API** (`settings.manage`): `GET/POST /api/admin/banners`,
  `PATCH/DELETE /api/admin/banners/[id]`, `POST /api/admin/banners/[id]/restore`,
  `POST /api/admin/banners/uploads`. Saving a replaced image deletes the old
  file; soft delete keeps the file (restore works).
- **Admin page:** Settings index gets a "Banners" card ("Photos shown at the
  top of the customer home screen"). Page follows News & Updates: list with
  thumbnail, file name, Order, Active, created/updated by; drawer with Image
  (required), Order, Active; Deleted chip + restore.
- **Customer API:** `GET /api/customer/banners` → `{ banners: [{ id, url }] }`,
  active + not deleted, in order.
- **Mini App:** `HomeHeader` takes the banner URLs; fixed photo stays
  underneath as fallback; Oct 14 slideshow behaviour (5 s crossfade, swipe ≥ 40 px,
  dots when 2+, a swipe/dot restarts the timer, no auto-advance with
  reduced motion).
- **next.config.ts:** add `/storage/v1/object/public/banners/**` to `remotePatterns`.

## Constraints
- Code left uncommitted. Restart `pnpm dev` after the Prisma change.
- Prod needs the `banners` bucket (public, 5 MB, jpeg/png/webp) before go-live.

## Left to the builder
- Exact copy, empty-state text, tests for the pure helpers + slide stepping.
