# Announcements — design (2026-11-27)

## Why
Staff want to publish announcements to customers themselves: write one in
Admin › Settings, and customers see it on Mini App Home and tap it to read the
detail (photo + styled text). Settings › News & Updates was meant for this but
is plain text only and the Mini App never shows it.

## Goals
- Settings › Announcements replaces Settings › News & Updates.
- An announcement = banner photo, title, rich-text description (styled text +
  photos inside), valid from / valid to, Seq no, Active. Title and description
  in English and Khmer.
- Mini App Home: an "Announcements" section under "Your Upcoming" — cards that
  scroll sideways. Tapping a card opens a bottom drawer with the detail.

## Non-goals
- No per-branch announcements, no colour styles, no Draft/Live switch.
- No push/Telegram message when an announcement is published.
- No tap action other than opening the drawer (no "Book now" button).
- No video, tables or embeds in the description.
- No read/unread tracking, no analytics event.

## Anti-goals
- A description must never be able to run script or load content from outside
  our storage in the customer's Mini App.
- Home must not open slower: no editor code in the Mini App bundle.

## Approaches

**Where it lives**
- **A. Replace News & Updates (chosen by the user).** One screen for staff, no
  dead menu. The table is renamed and reshaped; existing rows are kept.
- B. New screen beside News & Updates. Touches no old code but leaves two
  similar menus, one of which does nothing. Not chosen.

**Rich text**
- **1. Tiptap editor in admin, saved as HTML, cleaned on the server (chosen by
  the user).** The Mini App only displays HTML — no editor library there.
- 2. Tiptap saving its JSON. No cleaning step, but the Mini App would need part
  of the editor library to draw it. Not chosen (Home speed).
- 3. Markdown text box. Cheapest, but staff don't see the styled result. Not
  chosen (not really rich text).

**Home card**
- A. Photo on top, title below.
- **B. Title on the photo, like the branch cards (chosen by the user).**

## Design

### Database
Migration `20261127100000_announcements` reshapes `news_banners` in place:

- Rename table `news_banners` → `announcements` (plus its primary key,
  uuid index and id sequence). Prisma model `NewsBanner` → `Announcement`.
- `title` → `title_en` (varchar 255, required). Add `title_km` (varchar 255, null).
- `body` → `description_en` (text, null). Add `description_km` (text, null).
  Existing plain-text bodies are converted to HTML during the migration:
  escaped, wrapped in `<p>`, line breaks → `<br>`.
- Add `banner jsonb NULL` (`{ name, url }`, same shape as `home_banners.image`).
- Add `valid_from date NULL`, `valid_to date NULL` — whole venue days.
- Add `seq_no int NULL`.
- `is_active`: becomes `is_active AND is_live`, then **forced to false for
  every existing row** (they have no banner, so they can't show). Default true.
- Drop `is_live`, `color_style`, `branch_id` (and its foreign key).
- Kept as is: `id`, `uuid`, `internal_note`, `created_by`, `updated_by`,
  `created_at`, `updated_at`, `deleted_at`.

### When a customer sees an announcement
All of: not deleted, Active, has a banner, `valid_from` is blank or ≤ today,
`valid_to` is blank or ≥ today. "Today" is the venue day (Cambodia, UTC+7,
`venueTodayISO()`), so "Valid to 31 Dec" shows through the end of 31 December.

Order on Home: Seq no ascending, blanks last, then newest first.

The same rule gives the admin list its one-word status (one pure function,
used by both): **Active** (was "Showing" — changed at the user's ask, 2026-11-27), **Not yet** (start date in the future), **Ended**
(end date passed), **Off** (Active switch off). Off wins over the dates.

### Languages
- English title is required. Khmer title, and both descriptions, are optional.
- A customer on Khmer sees the Khmer title/description; where Khmer is blank
  they see the English one. Title and description fall back separately.
- The banner photo is shared by both languages.
- The customer API returns both languages; the Mini App picks. Switching
  language needs no reload.

### Rich text
- **Editor:** Tiptap (`@tiptap/react`, `@tiptap/starter-kit`, image extension),
  admin only. Toolbar: bold, italic, underline, heading (H2), sub-heading (H3),
  bullet list, numbered list, link, image.
- **Image in the description:** the image button picks a file, uploads it the
  same way the banner field does (signed URL straight to Supabase), and inserts
  it. Same limits: JPG/PNG/WebP, 5 MB. Save is disabled while an upload runs.
- **Pasted content (my call):** photos pasted or dragged in from elsewhere
  (Facebook, Word) are removed at paste time, so the editor always shows what
  will be saved — never a photo that vanishes on Save. A hint under the editor
  says "Add photos with the image button." Pasted text keeps its bold, lists
  and headings; other styling is dropped.
- **Cleaning (server, on every save):** `sanitize-html` with a fixed allow-list.
  - Tags: `p br strong b em i u s h2 h3 ul ol li a img`. Everything else is
    removed (text inside is kept, `script`/`style` content is dropped).
  - `a`: `href` only, schemes `http` and `https` only (my call: Telegram
    drops `mailto:`/`tel:` inside the Mini App, so they would do nothing);
    always gets `target="_blank" rel="noopener noreferrer"`.
  - `img`: `src` and `alt` only, and `src` must be a URL inside our
    `announcements` bucket — any other image is removed.
  - No `style`, `class`, `id` or event attributes.
  - A description that is empty after cleaning (e.g. `<p></p>`) saves as null.
  - Max 50,000 characters of HTML per language.
- **Display (Mini App drawer, admin view dialog):** the stored HTML is rendered
  as is inside a `.rich-text` wrapper that styles headings, lists, links and
  images (images full width, rounded). Stored HTML is trusted because nothing
  reaches the column without the cleaning step.
- **Links in the Mini App** open with the existing `openExternal()` (Telegram
  `openLink`), not inside the Mini App's web view.

### Storage
- New public bucket `announcements` (public, 5 MB, jpeg/png/webp — same as
  `banners`). One folder `images/` for both banner photos and description
  photos.
- Replacing a banner deletes the old banner file (existing pattern). Soft
  delete keeps files so Restore works.
- Description photos are **not** auto-deleted when removed from the text (my
  call: the same photo may be pasted into both languages or another
  announcement; a file left behind is harmless).
- `next.config.ts`: add `/storage/v1/object/public/announcements/**` to
  `remotePatterns`.

### Admin
- **Settings index:** the "News & Updates" card becomes "Announcements"
  ("News and notices shown on the customer home screen"), linking to
  `/admin/settings/announcements`. The old `/admin/settings/news` page is removed.
- **API** (`settings.manage`), replacing `/api/admin/news*`:
  `GET/POST /api/admin/announcements`, `PATCH/DELETE /api/admin/announcements/[id]`,
  `POST /api/admin/announcements/[id]/restore`,
  `POST /api/admin/announcements/uploads`.
- **List** (server-paged like News today): ID, Banner thumbnail + English
  title, Valid ("27 Nov → 31 Dec", "From 27 Nov", "Until 31 Dec", "No limit"),
  Seq no, Status badge, Created by, Updated by, row actions. Sortable: ID,
  Title, Seq no, Created, Updated. Deleted chip + restore as today.
- **Row actions (user: "use the old system standard"):** the same View / Edit
  icons every Settings list uses, Delete inside the View dialog — not the
  `[Edit][Delete]` text buttons in the sketch. The same rule applies wherever
  an existing Settings pattern covers the case.
- **Drawer** (wider than the default sheet, to fit the editor):
  Banner (required, 16:9) · tabs **English** | **Khmer**, each with Title and
  Description editor (both stay mounted so switching tabs loses nothing) ·
  Valid from / Valid to (date pickers, both optional, each clearable) ·
  Seq no · Active switch · Internal note.
- **Validation:** banner required; English title required; Valid to can't be
  before Valid from; Seq no a whole number ≥ 0 or blank.
- **View dialog:** banner, both titles, both descriptions rendered, valid
  dates, Seq no, status, internal note, created/updated by.

### Customer API
`GET /api/customer/announcements` (replaces the unused `/api/customer/news`) →

```json
{ "announcements": [
  { "id": "12", "bannerUrl": "https://…",
    "title": { "en": "…", "km": "…" | null },
    "description": { "en": "<p>…</p>" | null, "km": "<p>…</p>" | null } }
] }
```

Only what the "When a customer sees" rule lets through. Never `internal_note`.

### Mini App
- **Home section** below "Your Upcoming": heading "Announcements" (EN) /
  Khmer equivalent, then a sideways-scrolling row. Hidden entirely when there
  are none, and while loading (no skeleton — it is the last thing on the page).
- **Card (option B):** ~260 px wide, 16:9, photo fills the card, dark gradient
  at the bottom, white bold title over it, two lines max. Scroll snaps to
  cards; the row bleeds to the screen edges so the next card peeks in.
- **Drawer:** full screen (changed from a Top-up-style bottom sheet at the
  user's ask, 2026-11-27) — it covers Home and the bottom nav, as wide as the
  Mini App's column. Banner photo edge to edge at the very top (no margin,
  radius or border — user's ask, 2026-11-27), ✕ button floating over its top
  right corner, then title and description with side margins. Escape, focus
  return. Only the content scrolls; the ✕ stays put.
  Closes with ✕ or Escape. No swipe-to-close (changed from the sketch):
  Telegram's own downward swipe collapses the whole Mini App. No buttons.
- New i18n keys in `home` (EN + KM); the Khmer wording goes on the Khmer
  sign-off list with the rest.

## Constraints
- Code left uncommitted. Restart `pnpm dev` after the Prisma change.
- The migration SQL is hand-written and applied with `prisma migrate deploy`
  (not `migrate dev`: the dev database has drifted from this branch before).
  It drops columns, so it is applied to the dev database only after the user
  says so.
- Dev and prod need the `announcements` bucket (public, 5 MB, jpeg/png/webp).
- The migration renames a table: during a deploy, the old Settings › News page
  errors until the new build is live. Nothing customer-facing reads the table
  today.
- Next.js here is 16.x with breaking changes — read
  `node_modules/next/dist/docs/` before writing route/page code.

## Left to the builder
- Exact copy and empty-state text, card and `.rich-text` spacing.
- Tests for the pure parts: input schema, HTML cleaning, the status / visible
  rule, language fallback, list ordering.
- Sample seed rows (`seed-sample.ts`, `reset-sample.ts`) updated to the new shape.

## Amendment (2026-11-27, later): optional video

Asked for by the user after the first build; the three choices below were
offered and the user said to go with the recommendations.

- **Photo stays required, video is optional.** The photo is still the Home
  card. With a video, the opened announcement plays it in the header in place
  of the photo; the photo shows only until the video has loaded (it is the
  video's poster). The header never shows both.
- **Playback:** starts by itself, muted, inline, with the player's own
  controls (sound, pause, full screen). Phones only allow a video to start by
  itself when muted. No loop. The header stays 16:9; a tall video keeps its
  shape with black at the sides.
- **Home card:** unchanged, plus a small ▶ mark top right when the
  announcement has a video. Nothing plays on Home.
- **Limits:** MP4 only, max 30 MB. iPhone .MOV is refused (often unplayable
  on Android). Nothing converts or compresses video — staff upload a ready
  MP4.
- **Storage:** same `announcements` bucket, folder `videos/`. The bucket's
  own limits are therefore 30 MB and JPG/PNG/WebP/MP4; the 5 MB photo limit is
  held by the upload route and the form, no longer by the bucket. Dev bucket
  updated 2026-11-27; **prod needs the same at go-live**.
- **Database:** `announcements.video JSONB` (`{ name, url }`, null = none),
  migration `20261127160000_announcement_video`, applied to dev 2026-11-27.
  A saved video must be `videos/<id>.mp4` in our bucket. Replacing or removing
  it deletes the old file after the save, like the banner.
- **Admin:** "Video (optional)" under Banner in the drawer (pick a file, then
  a player to check it, Replace, Remove); a Video row in the View dialog.
  Upload route `POST /api/admin/announcements/video-uploads`.
- **Customer API:** each announcement gains `videoUrl` (string or null).

## Amendment (2026-11-28): valid from / valid to carry a time

Asked for by the user; previewed and approved. This replaces "whole venue
days" everywhere above.

- **Rule:** valid from and valid to are a date and a time, to the minute, in
  venue time (Phnom Penh). Both end minutes are included: valid to 18:00
  still shows at 18:00 and has ended at 18:01. Blank still means no limit.
  Status (Active / Not yet / Ended) and what customers see use the same rule.
- **Form:** each field is the date picker, a time box beside it and Clear,
  one field under the other. Picking a date fills the time with 00:00 (Valid
  from) or 23:59 (Valid to), so a whole day needs no typing. The time box is
  disabled until there is a date. Valid to can't be before Valid from, to the
  minute.
- **List:** two columns, "Valid From" and "Valid To" (user's choice,
  2026-11-28), each like "1 Dec 2026, 09:00" (24-hour clock), 165 px wide; a
  blank side reads "No limit". The View dialog and the Deleted list keep the
  one-line form "1 Dec 2026, 09:00 → 31 Dec 2026, 18:00".
- **Customer:** a customer with Home already open sees a start or end on the
  next refresh, not at the exact second.
- **API:** the form sends `YYYY-MM-DDTHH:MM` in venue time; the server saves
  the instant.
- **Database:** `valid_from` / `valid_to` change from DATE to TIMESTAMP(3),
  migration `20261128120000_announcement_valid_time`. Existing rows keep
  their meaning: valid from → 00:00 that day, valid to → 23:59 that day.
  Applied to dev 2026-11-28; prod gets it at go-live.

