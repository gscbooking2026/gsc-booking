# Announcements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settings › Announcements (replacing News & Updates) lets staff publish bilingual rich-text announcements that customers see as cards on Mini App Home and open in a bottom drawer.

**Architecture:** The `news_banners` table is reshaped into `announcements` by one hand-written migration. Pure rules (status, language fallback, HTML cleaning) live in small server-free modules shared by admin, API and Mini App; `lib/core/announcements.ts` owns the database access. Admin gets a Tiptap editor that saves HTML, cleaned on the server on every save; the Mini App only renders that HTML.

**Tech Stack:** Next.js 16.3 (read `node_modules/next/dist/docs/` before route/page code), React 19, Prisma 6, zod 4, Supabase Storage, SWR, Tailwind 4, vitest. New: `@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/extension-image`, `@tiptap/pm`, `sanitize-html` (+ `@types/sanitize-html`).

**Spec:** `docs/superpowers/specs/2026-11-27-announcements-design.md`

## Global Constraints

- **No commits.** Leave everything uncommitted for the user (overrides the skill's commit steps).
- **Do not apply the migration or create the bucket** until the user says so; `prisma generate` is fine.
- Follow existing Settings patterns ("use the old system standard"): View / Edit row icons, Delete in the View dialog, `DeletedItemsPanel`, `useServerList`, `ImageUploadField`, `useConfirmClose`, `createDrawerSession`.
- Bucket `announcements`, folder `images/`; JPG/PNG/WebP, 5 MB.
- Allowed HTML tags: `p br strong b em i u s h2 h3 ul ol li a img`. Links `http`/`https` only, forced `target="_blank" rel="noopener noreferrer"`. `img` `src` must be inside the `announcements` bucket. Max 50,000 characters of HTML per language.
- "Today" is `venueTodayISO()` (UTC+7). Valid dates are whole days, inclusive.
- English title required; Khmer falls back to English per field.
- Mini App text comes from the i18n dictionaries (`no-hardcoded-text.test.ts`).
- Verify with `pnpm test`, `pnpm exec tsc --noEmit`, `pnpm lint`.

## Review Focus

1. HTML pasted from Word/Facebook (`style`, `class`, `<script>`, `onerror`, `javascript:` links, outside images) → saved description contains none of it. *(Task 2)*
2. Day boundary: at 00:30 Cambodia time on 1 Jan (17:30 UTC, 31 Dec) an announcement "valid to 31 Dec" is **Ended**, and one "valid from 1 Jan" is **Showing**. *(Task 1, Task 3)*
3. Khmer blank, whitespace-only or an empty editor (`<p></p>`) → customer on Khmer sees the English text, never an empty title or drawer. *(Task 1, Task 2)*
4. A row with no banner or a malformed `banner` value → left out of Home, no crash. *(Task 3)*
5. Valid to earlier than Valid from, negative or fractional Seq no → rejected with a readable message. *(Task 3)*

---

### Task 1: Shared rules — status and language fallback

**Files:**
- Create: `lib/announcements.ts`, `lib/announcements.test.ts`
- Modify: `lib/storage-images.ts` (add target)

**Interfaces — Produces:**
```ts
// lib/storage-images.ts
export const ANNOUNCEMENT_TARGET = { bucket: "announcements", folder: "images" } as const satisfies ImageTarget;

// lib/announcements.ts — imports nothing server-only
export type AnnouncementStatus = "showing" | "not_yet" | "ended" | "off";
export const ANNOUNCEMENT_STATUS_LABEL: Record<AnnouncementStatus, string>; // Showing, Not yet, Ended, Off
/** Dates are "YYYY-MM-DD" or null. Off wins over the dates. */
export function announcementStatus(
  a: { isActive: boolean; validFrom: string | null; validTo: string | null },
  todayISO: string,
): AnnouncementStatus;
export type Localized = { en: string | null; km: string | null };
/** Khmer when asked for and not blank, else English; null when both blank. */
export function localized(text: Localized, lang: "en" | "km"): string | null;
/** "YYYY-MM-DD" from a Date/ISO string/null — what a `@db.Date` column serialises to. */
export function toDateISO(value: Date | string | null | undefined): string | null;
```

- [ ] **Step 1: Failing tests** in `lib/announcements.test.ts`:
  - `announcementStatus`: inactive → `off` even inside the dates; no dates + active → `showing`; `validFrom` tomorrow → `not_yet`; `validFrom` = today → `showing`; `validTo` = today → `showing`; `validTo` yesterday → `ended`.
  - Day boundary (Review Focus 2): `announcementStatus({isActive:true, validFrom:null, validTo:"2026-12-31"}, venueTodayISO(new Date("2026-12-31T17:30:00Z")))` → `ended`; with `validFrom:"2027-01-01"`, `validTo:null` → `showing`.
  - `localized`: km present → km; km `null`, `""`, `"   "` → en; lang `en` ignores km; both blank → `null`.
  - `toDateISO`: `new Date("2026-11-27T00:00:00.000Z")` → `"2026-11-27"`; `"2026-11-27T00:00:00.000Z"` → `"2026-11-27"`; `null` → `null`.
- [ ] **Step 2:** `pnpm vitest run lib/announcements.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement. ISO date strings compare correctly as strings.
- [ ] **Step 4:** Same command → PASS.

### Task 2: HTML cleaning

**Files:**
- Create: `lib/rich-text.ts`, `lib/rich-text.test.ts`
- Modify: `package.json` (`pnpm add sanitize-html`, `pnpm add -D @types/sanitize-html`)

**Interfaces — Produces:**
```ts
export const RICH_TEXT_MAX_LENGTH = 50_000;
/** Allow-list clean (see Global Constraints). Returns null when nothing visible is left. */
export function cleanRichText(html: string | null | undefined, isAllowedImage: (src: string) => boolean): string | null;
/** True when the HTML has no text and no image — "<p></p>", "<p><br></p>", whitespace. */
export function isBlankRichText(html: string | null | undefined): boolean;
```

- [ ] **Step 1: Failing tests** (`isAllowedImage = (s) => s.startsWith("https://ok/")`):
  - keeps `<p><strong>a</strong> <em>b</em> <u>c</u></p><h2>t</h2><h3>s</h3><ul><li>x</li></ul><ol><li>y</li></ol>` unchanged.
  - `<p style="color:red" class="x" id="y" onclick="z()">a</p>` → `<p>a</p>`.
  - `<script>alert(1)</script><p>a</p>` → `<p>a</p>`; `<style>p{}</style>` content dropped.
  - `<h1>a</h1><div>b</div><table><tr><td>c</td></tr></table>` → tags gone, text `a`, `b`, `c` kept.
  - `<a href="https://x.com" onclick="y()">l</a>` → `<a href="https://x.com" target="_blank" rel="noopener noreferrer">l</a>`.
  - `href="javascript:alert(1)"`, `href="mailto:a@b.c"`, `href="tel:012"` → anchor has no `href`.
  - `<img src="https://ok/a.jpg" alt="x" onerror="y()" width="9">` → `<img src="https://ok/a.jpg" alt="x" />` (assert: has src+alt, no `onerror`, no `width`).
  - `<img src="https://evil/a.jpg">` and `<img src="data:image/png;base64,AAAA">` → removed.
  - `null`, `""`, `"<p></p>"`, `"<p><br></p>"`, `"  "` → `null`; `<p><img src="https://ok/a.jpg"></p>` → not null.
- [ ] **Step 2:** `pnpm vitest run lib/rich-text.test.ts` → FAIL.
- [ ] **Step 3:** Implement with `sanitize-html`: `allowedTags`, `allowedAttributes: { a: ["href","target","rel"], img: ["src","alt"] }`, `allowedSchemes: ["http","https"]`, `transformTags.a` to force target/rel, `exclusiveFilter` to drop `img` whose `src` fails `isAllowedImage`.
- [ ] **Step 4:** Same command → PASS.

### Task 3: Database + core

**Files:**
- Create: `prisma/migrations/20261127100000_announcements/migration.sql`, `lib/core/announcements.ts`, `lib/core/announcements.test.ts`
- Modify: `prisma/schema.prisma` (model `NewsBanner` → `Announcement`, remove `Branch` back-relation), `prisma/seed-sample.ts`, `prisma/reset-sample.ts`
- Delete: `lib/core/news.ts`, `lib/core/news.test.ts`

**Interfaces — Consumes:** Task 1, Task 2. **Produces:**
```ts
export const announcementInputSchema; // zod — fields below
// { banner: StoredImage (imageSchema(ANNOUNCEMENT_TARGET.bucket)), titleEn: string(1..255),
//   titleKm?: string|null (≤255), descriptionEn?: string|null, descriptionKm?: string|null (≤ RICH_TEXT_MAX_LENGTH),
//   validFrom?: "YYYY-MM-DD"|null, validTo?: "YYYY-MM-DD"|null, seqNo?: int≥0|null,
//   isActive?: boolean, internalNote?: string|null (≤1000) }
export const ANNOUNCEMENT_LIST_SORT_KEYS = ["id", "title", "seqNo", "createdAt", "updatedAt"] as const;
export const announcementListQuerySchema; // listPageQueryFields + sort (default "id"), no `q`
export function announcementListOrderBy(sort, dir): Prisma.AnnouncementOrderByWithRelationInput[];
export function listAnnouncementsPage(query): Promise<{ announcements: Row[]; total: number }>; // withActorNames
export function listDeletedAnnouncements(): Promise<Row[]>;
export function visibleAnnouncementsWhere(todayISO: string): Prisma.AnnouncementWhereInput;
export function listVisibleAnnouncements(todayISO?: string): Promise<Row[]>; // seqNo asc nulls last, then id desc
export function countAnnouncements(): Promise<number>;
export function createAnnouncement(input, createdBy: bigint): Promise<Row>;
export function updateAnnouncement(id: bigint, input, updatedBy: bigint): Promise<Row>; // then removes the replaced banner file
export function deleteAnnouncement(id: bigint): Promise<Row>;   // soft
export function restoreAnnouncement(id: bigint): Promise<Row>;
```

Model columns: `titleEn @map("title_en")`, `titleKm`, `descriptionEn`, `descriptionKm`, `banner Json?`, `validFrom DateTime? @db.Date`, `validTo DateTime? @db.Date`, `seqNo Int?`, `isActive Boolean @default(true)`, `internalNote`, audit + `deletedAt`; `@@map("announcements")`.

- [ ] **Step 1: Migration SQL** (order matters):
  1. `ALTER TABLE "news_banners" RENAME TO "announcements"`; rename `news_banners_pkey`, index `news_banners_uuid_key`, sequence `news_banners_id_seq`.
  2. Rename `title` → `title_en`, `body` → `description_en`; add `title_km VARCHAR(255)`, `description_km TEXT`, `banner JSONB`, `valid_from DATE`, `valid_to DATE`, `seq_no INTEGER`.
  3. Convert bodies: escape `&`, `<`, `>` (in that order), newlines → `<br>`, wrap in `<p>…</p>`; blank → NULL.
  4. `UPDATE "announcements" SET "is_active" = false;` then `ALTER COLUMN "is_active" SET DEFAULT true`.
  5. Drop the `branch_id` foreign key (`IF EXISTS`), then `DROP COLUMN "is_live", "color_style", "branch_id"`.
- [ ] **Step 2:** Update `schema.prisma`; `pnpm prisma generate`; `pnpm prisma validate` → OK.
- [ ] **Step 3: Failing tests** in `lib/core/announcements.test.ts` (mock `@/lib/prisma` as `news.test.ts` did):
  - schema accepts the minimal input `{ banner, titleEn }`; trims `titleEn`; rejects blank `titleEn`, a banner URL outside the bucket, `validFrom:"2026-12-31"` + `validTo:"2026-12-01"` (message "Valid to can't be before Valid from"), `seqNo: -1`, `seqNo: 1.5`, `validFrom: "31/12/2026"` *(Review Focus 5)*. Same-day from/to is accepted.
  - query schema: `{limit:"25"}` → `{limit:25, offset:0, sort:"id", dir:"desc"}`; rejects `sort:"status"`.
  - `announcementListOrderBy("title","asc")` → `[{ titleEn: "asc" }, { id: "desc" }]`; `"seqNo"` → nulls last both ways.
  - `visibleAnnouncementsWhere("2026-12-31")` → `deletedAt: null`, `isActive: true`, banner not DB-null, and the two date `OR`s compare against `new Date("2026-12-31T00:00:00.000Z")`.
  - `createAnnouncement` cleans descriptions: input `descriptionEn: '<p onclick="x()">a</p><script>b</script>'`, `descriptionKm: "<p></p>"` → `create` called with `descriptionEn: "<p>a</p>"`, `descriptionKm: null`, `titleKm: null` for `"  "`, `validFrom` as a UTC-midnight `Date`.
  - `updateAnnouncement` with a different banner URL → `removeImages("announcements", ["images/old.jpg"])`; same URL → not called.
- [ ] **Step 4:** `pnpm vitest run lib/core/announcements.test.ts` → FAIL.
- [ ] **Step 5:** Implement `lib/core/announcements.ts`; delete `lib/core/news.ts` + test; update the sample seed (3 rows in the new shape, no banner, inactive) and `reset-sample.ts` (`prisma.announcement`, `titleEn`).
- [ ] **Step 6:** Same command → PASS.

### Task 4: API routes

**Files:**
- Create: `app/api/admin/announcements/route.ts`, `…/[id]/route.ts`, `…/[id]/restore/route.ts`, `…/uploads/route.ts`, `app/api/customer/announcements/route.ts`, `app/api/customer/announcements/route.test.ts`
- Modify: `next.config.ts` (add the `announcements/**` remote pattern)
- Delete: `app/api/admin/news/`, `app/api/customer/news/`

**Interfaces — Produces:**
- Admin `GET /api/admin/announcements?limit&offset&sort&dir` → `{ announcements, total }`; `?deleted=true` → `{ announcements }`. `POST` → 201 `{ announcement }`. `PATCH/DELETE /[id]`, `POST /[id]/restore`, `POST /uploads` (`imageUploadRoute(ANNOUNCEMENT_TARGET)`). All `settings.manage`.
- Customer `GET /api/customer/announcements` →
  `{ announcements: { id: string; bannerUrl: string; title: Localized & { en: string }; description: Localized }[] }`.

- [ ] **Step 1: Failing test** for the customer route (mock `requireCustomer` + `listVisibleAnnouncements`): a good row is projected to exactly `id, bannerUrl, title, description` (no `internalNote`); a row with `banner: null` and one with `banner: { foo: 1 }` are left out *(Review Focus 4)*.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Write the five routes after the News/Banners routes they replace. **Step 4:** Run → PASS.

### Task 5: Rich-text editor (admin)

**Files:**
- Create: `app/admin/(dashboard)/_components/rich-text-editor.tsx`
- Modify: `app/admin/(dashboard)/_components/image-upload-field.tsx` (export `uploadImage`), `app/globals.css` (`.rich-text` styles), `package.json` (Tiptap packages)

**Interfaces — Produces:**
```tsx
export function RichTextEditor(props: {
  id: string;
  value: string;                       // HTML; read once when the editor mounts
  onChange: (html: string) => void;
  uploadUrl: string;                   // "/api/admin/announcements/uploads"
  bucket: string;
  onPendingChange: (delta: number) => void;
}): JSX.Element;
```
- Toolbar (outline icon buttons with `aria-label` and pressed state): Bold, Italic, Underline, Heading (H2), Sub-heading (H3), Bullet list, Numbered list, Link (prompt for URL; blank removes), Image (file picker → `uploadImage` → insert).
- StarterKit limited to heading levels 2–3; code, code block, blockquote and horizontal rule off. Link: `openOnClick: false`, protocols http/https.
- `immediatelyRender: false` (SSR). `transformPastedHTML` strips every `<img>` whose `src` is not inside `bucket`; dropped/pasted image files are ignored. Hint under the box: "Add photos with the image button."
- `.rich-text` (unlayered CSS, used by editor content, admin View dialog and Mini App drawer): paragraph spacing, `h2`/`h3` sizes, `ul`/`ol` markers + indent, underlined brand-blue links, `img { width:100%; height:auto; border-radius }`, `overflow-wrap: anywhere`.

- [ ] **Step 1:** `pnpm add @tiptap/react @tiptap/starter-kit @tiptap/extension-image @tiptap/pm`. **Step 2:** Build the component. **Step 3:** `pnpm exec tsc --noEmit` → clean.

### Task 6: Settings › Announcements screen

**Files:**
- Create: `app/admin/(dashboard)/settings/announcements/page.tsx`, `…/announcements-client.tsx`
- Modify: `app/admin/(dashboard)/settings/(index)/page.tsx` (card: label "Announcements", description "News and notices shown on the customer home screen", href, `countAnnouncements`)
- Delete: `app/admin/(dashboard)/settings/news/`

**Interfaces — Consumes:** Tasks 1, 4, 5.

- List: `useServerList("/api/admin/announcements", …)`; columns ID · Banner thumb + English title · Valid · Seq no · Status badge · Created By · Updated By · View/Edit icons. Valid text: "27 Nov → 31 Dec", "From 27 Nov", "Until 31 Dec", "No limit". Status tones: Showing positive, Not yet warning, Ended/Off neutral. Deleted chip → `DeletedItemsPanel` (`dataKey="announcements"`).
- Drawer (`SheetContent` widened to `sm:max-w-2xl`): `ImageUploadField` (required, 16/9, "1290 × 720 px") · `Tabs` English | Khmer with Title + `RichTextEditor` each, both panels kept mounted · two `DatePicker`s with a Clear button each · Seq no · Active switch ("Active (shown on customer home)") · `InternalNoteField`.
- Save disabled while saving, uploading, banner missing, English title blank, Seq no invalid, or Valid to < Valid from (inline message under the dates).
- View dialog: banner, titles, both descriptions in `.rich-text`, valid, Seq no, internal note, created/updated by; status pill; Delete.

- [ ] **Step 1:** Build page + client after `news-client.tsx`/`banners-client.tsx`. **Step 2:** Update the Settings index card. **Step 3:** Delete the News screen. **Step 4:** `pnpm exec tsc --noEmit` and `pnpm lint` → clean; `grep -rn "news" app lib prisma --include='*.ts*' -il` shows no leftover references to the removed modules.

### Task 7: Mini App Home section + drawer

**Files:**
- Create: `app/(mini-app)/_components/announcements-section.tsx`, `app/(mini-app)/_components/announcement-sheet.tsx`
- Modify: `app/(mini-app)/home-client.tsx`, `app/(mini-app)/_lib/types.ts` (`NewsItem` → `CustomerAnnouncement`), `app/(mini-app)/_i18n/messages/en/home.ts`, `…/km/home.ts`

**Interfaces — Consumes:** Task 1 (`localized`, `Localized`), Task 4 customer route.
```ts
export type CustomerAnnouncement = { id: string; bannerUrl: string; title: { en: string; km: string | null }; description: Localized };
```
- i18n: `home.announcements` = "Announcements" / "សេចក្ដីជូនដំណឹង".
- `AnnouncementsSection({ announcements })`: renders nothing for an empty list. Heading in the same style as "Your Upcoming"; row `-mx-5 flex gap-3 overflow-x-auto px-5 snap-x`, scrollbar hidden; each card a `<button>` `w-[260px] shrink-0 aspect-video rounded-2xl` with `Image fill`, the branch-card gradient, white bold title `line-clamp-2`. Tap → `haptic()` + open sheet.
- `AnnouncementSheet({ announcement, onClose })`: same shell as `TopUpSheet` (backdrop, `rounded-t-3xl`, grab handle, ✕ with `common.close`, Escape, focus return, `max-h-[85vh]`, only the content scrolls). Content: banner (16:9, rounded), title, then description HTML in `.rich-text` — omitted when null. Clicks on `a[href]` inside are intercepted → `openExternal(href)`.
- `home-client.tsx`: `useSWR("/api/customer/announcements")`; section rendered after "Your Upcoming".

- [ ] **Step 1:** Add the i18n keys (EN + KM) and the type. **Step 2:** Build the two components and wire Home. **Step 3:** `pnpm test` (includes `no-hardcoded-text` and the messages parity tests), `pnpm exec tsc --noEmit`, `pnpm lint` → all clean.

### Task 8: Whole-feature check

- [ ] `pnpm test`, `pnpm exec tsc --noEmit`, `pnpm lint` → clean.
- [ ] Ask the user before: applying the migration to the dev database (`pnpm prisma migrate deploy`) and creating the `announcements` bucket (public, 5 MB, jpeg/png/webp).
- [ ] After that, in the browser: create an announcement with both languages, an in-text photo and dates; confirm list status; open Mini App Home in EN and KH; open the drawer; tap a link; set Valid to yesterday → card gone.
- [ ] Report plainly which of these were actually run.
