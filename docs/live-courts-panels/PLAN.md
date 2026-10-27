# Live Courts Panels — Implementation Plan

Status: **Phases 1–5 built.** Unit-tested and checked against the dev DB. The in-browser check (phase 6) is waiting on a `pnpm dev` restart, because the running server still has the pre-`Panel` Prisma client.
Last updated: 24 Oct 2026.

This plan adapts [`SPEC.md`](SPEC.md) to the real GSC Booking codebase. Where they disagree, this plan wins and says why.

> **Update 26 Oct 2026. These changes supersede the sections below where they differ.**
> - `panels.layout` is now `panels.columns` (renamed 2026-10-26, migration `20261026140000_panels_layout_to_columns`), an **integer column count (1 or more — no upper limit since 2026-10-26 — default 4)**, not `columns | rows`. Migration `20261026100000_panel_layout_column_count` sets existing panels to 4.
> - The live screen is **columns only** (courts across, hours down). Nothing pages or rotates: every court and hour is on screen at once. A panel with fewer courts than its count keeps the 1/N width and leaves the right side empty (2 courts at 4 columns fill the left half). A panel with more courts puts them all in the one row (6 courts at 4 columns → 6 narrower columns). A red line marks the current time.
> - Booking blocks show the payment status (booking status pill, same colours as the admin badge) and the customer's phone masked on the server by `maskPhone` ("012 *** 678"); the full number never reaches the screen.
> - Live slots are clickable. An open slot is picked and the Live Courts selection bar appears (Book → walk-in drawer prefilled with that court, date and hour; Block → maintenance dialog; Clear). A maintenance block slot can be picked too (several on one court toggle together) and the bar offers Release block; a court wholly in maintenance stays inert — `live/slot-actions.tsx`. A booking opens in the drawer's edit mode. Maintenance slots can't be clicked.
> - The panel page is a normal dashboard page with the sidebar: a header (back, title, Live, Delete), a Settings card (Name, Columns as a number input, Branch) and the court lists, with Save at the bottom. The full-screen top bar is gone. Courts are added, removed and reordered by drag and drop only (no + / × buttons).
> - The Add panel dialog has only **Save** plus the ✕. Closing it after typing something asks before discarding.

---

## 1. Routes

| Route | Purpose | Permission |
|---|---|---|
| `/admin/panel` | Panel list, plus the **Add panel** dialog | `settings.manage` |
| `/admin/panel/[id]` | Full-screen panel page: rename, layout, courts and their order. It has its own URL, so refresh stays on the page, browser Back returns to the list, and the link can be shared. | `settings.manage` |
| `/admin/panel/[id]/live` | The live courts for **that one panel only**. There is no all-panels screen. | `bookings.manage`, the same as `/admin/live-courts` today |

**Decided 24 Oct 2026:**
- Each live screen shows one panel. A TV is set up once by opening its panel's URL.
- `/admin/live-courts` stays exactly as it is. The panel live screen is a new, separate, read-only page with no walk-in booking, maintenance blocks or feed rail, so booking behaviour is untouched.
- **Switching panels:**
  - a panel dropdown in the live screen header, which goes to `/admin/panel/{id}/live`
  - a bordered **▶ Live** button on each row of the panel list

  These replace the spec's single "Open live screen" button.

API routes follow the existing `app/api/admin/*` pattern: `requireApiPermission`, zod schemas in `lib/core/panels.ts`, `parseIdParam`, and `{ error }` with a 400.

---

## 2. Where the spec conflicts with the codebase

| # | Spec says | What the codebase has | Decision |
|---|---|---|---|
| 1 | Keep the existing Full Calendar setup | There's no Full Calendar. Live Courts is a custom grid. | Build panels with CSS grid, as the demo does. No calendar dependency. |
| 2 | **Column count** (1–12 courts per row, wrapping) | — | **Replaced by `layout`**, see §3. A panel shows its courts either as **columns** or as **rows**. |
| 3 | Hourly slots, fixed 06:00–24:00 | Bookings can start on the half hour, and each branch has its own open/close hours | Use the branch's open hours. Booking blocks can start or end mid-cell. |
| 4 | Seed "Branch A, Courts 1–10" and "Branch B, Courts 1–2" | Real branches are "Grand Sports — Phnom Penh" (12 courts) and "… Phnom Penh II" (1 court). `/admin/live-courts` doesn't use panels. | **No seed.** The spec seeded only so the old screen would look unchanged, and the old screen stays as it is. Admins create panels. |
| 5 | Courts have a `name` | Courts have a `code` ("Badminton Court 1") | Use `code`. |
| 6 | Panels can't be deleted | Every settings table soft-deletes with `deleted_at` | Soft-delete panels. |
| 7 | LIVE / NEW status | The demo never stores NEW | Add `is_active`. Show LIVE when active with courts, NEW when it has no courts, OFF when inactive. |
| 8 | Field errors, `updatedAt` optimistic locking | API returns a single `{ error }`, and nothing locks optimistically | Inline validation in the form, plus one server message. No locking. |
| 9 | DB trigger for "court is in the panel's branch" | No triggers or CHECKs anywhere in the migrations | Check it in the service. Add two cheap CHECKs as a backstop. |
| 10 | SortableJS | No drag-and-drop library installed | Add SortableJS. It's the only new dependency, added in the UI phase. |

---

## 3. Database design

Two new tables. Nothing existing changes except Prisma back-relations on `Branch` and `Court`.

### Layout: columns or rows

A panel draws its courts in one of two directions:

| `layout` | Courts | Time | Looks like |
|---|---|---|---|
| `columns` | across, one column per court | down, one row per hour | Panel ABC: Badminton Court 1 and 2 side by side, 06:00 → 23:00 down the left |
| `rows` | down, one row per court | across, one column per hour | Panel A: Badminton Court 1–8 stacked, 06:00 → 23:00 along the top |

Every court on the panel gets its own column (or row). There's no "N per row" wrapping. To split a branch's courts across two blocks, make two panels. `layout` replaces the spec's `column_count`.

### Schema

```prisma
model Panel {
  id        BigInt    @id @default(autoincrement())
  uuid      String    @unique @default(uuid()) @db.Uuid
  branchId  BigInt    @map("branch_id")            // fixed after create
  branch    Branch    @relation(fields: [branchId], references: [id])
  name      String    @db.VarChar(40)
  layout    String    @default("columns") @db.VarChar(16) // columns | rows (PANEL_LAYOUTS)
  isActive  Boolean   @default(true) @map("is_active")
  createdBy BigInt?   @map("created_by")
  updatedBy BigInt?   @map("updated_by")
  createdAt DateTime? @default(now()) @map("created_at")
  updatedAt DateTime? @updatedAt @map("updated_at")
  deletedAt DateTime? @map("deleted_at")

  courts PanelCourt[]

  @@index([branchId])
  @@map("panels")
}

model PanelCourt {
  id        BigInt    @id @default(autoincrement())
  panelId   BigInt    @map("panel_id")
  panel     Panel     @relation(fields: [panelId], references: [id], onDelete: Cascade)
  courtId   BigInt    @map("court_id")
  court     Court     @relation(fields: [courtId], references: [id])
  position  Int                                     // 0-based display order
  createdAt DateTime? @default(now()) @map("created_at")

  @@unique([panelId, courtId], map: "panel_courts_pair")     // once per panel
  @@unique([panelId, position], map: "panel_courts_position")
  @@index([courtId])
  @@map("panel_courts")
}
```

`layout` is a `VarChar` with a TypeScript const list (`PANEL_LAYOUTS = ["columns", "rows"] as const`). That's how `courts.status` and `bookings.source` already work: no Postgres enums.

### Key decisions

- **Project conventions:** a `BigInt` id plus a public `uuid`, snake_case via `@map`, `created_by` / `updated_by` / `deleted_at`. Panels list in id order — `seq_no` was dropped on 2026-10-26 since nothing reorders them. The join table has its own `id` and a named unique pair, like `court_sports` and `coupon_branches`.
- **Atomic court save:** `PATCH` sends the full ordered `courtIds`. In one `$transaction`, delete the panel's rows, then `createMany` the new list. So the spec's deferrable unique on `position` isn't needed (Prisma can't express it anyway), and a failed save leaves the saved panel unchanged.
- **Branch rule in the service:** every court must belong to the panel's branch, not be soft-deleted, and appear once. Checked with zod and one query inside the transaction.
- **Stale courts are filtered when read, not cleaned up:** courts that were soft-deleted, made inactive or moved to another branch are skipped. Bookings are never touched.
- **CHECK backstops** (raw SQL, invisible to Prisma, so no schema drift):
  - `panels.layout IN ('columns','rows')`
  - `char_length(btrim(name)) BETWEEN 1 AND 40`
  - `panel_courts.position >= 0`
- **Cascade is only a safety net:** panels are soft-deleted, so it runs only on a hard delete.

### Migration and seed

One migration, `20261024100000_add_panels`. It was applied to the dev DB on 24 Oct 2026 with `prisma migrate deploy`, not `migrate dev`, so it can't trigger a reset on the drifted dev DB.

**Renamed 24 Oct 2026**, before any commit: `live_panels` / `live_panel_courts` (`LivePanel` / `LivePanelCourt`) became `panels` / `panel_courts` (`Panel` / `PanelCourt`). The first version existed only on the dev DB, with empty tables. It was dropped, its `_prisma_migrations` row was deleted, and this migration was applied in its place, so there is no rename migration.

It creates both tables, their indexes, foreign keys and CHECKs. It has **no seed**: the tables start empty in every environment, and admins create panels in `/admin/panel` (decided 24 Oct 2026). It's purely additive, so existing data and screens are unaffected.

**Checks run on the dev DB after migrating:**
- Both tables, indexes and CHECKs exist, and both tables are empty.
- An invalid `layout`, an empty name and a negative position are each rejected.
- A duplicate court on the same panel is rejected.
- `prisma migrate status` is clean.
- `pnpm test` still passes.

Restart `pnpm dev` after `prisma generate`.

**Results (24 Oct 2026):** every check passed.
- **Constraints:** each bad input was rejected by the named constraint:
  - layout `grid`, a blank name and a negative position by the three CHECKs
  - a 41-character name by `VARCHAR(40)`
  - an unknown branch or court by its foreign key
  - a duplicate court or position on a panel by the unique pair
  - hard-deleting a court that's on a panel by the court foreign key
- **Allowed cases worked:** create, the same court on two panels, the default layout `columns`, delete-and-recreate in a new order, and the cascade on a panel hard delete.
- **No test rows left:** all of this ran in rolled-back transactions; afterwards both tables were empty.
- **Status and drift:** `migrate status` is up to date, and comparing the dev DB with the schema shows no drift on the new tables. The only drift is older and unrelated: `branches.banner/photos` and `payments.aba_qr_*` exist in the DB but not in the schema.
- **Tests:** `pnpm test` 727/727, and `tsc --noEmit` is clean.

---

## 4. Live screen, as built

**One panel per screen, so no multi-panel packing.** The spec's fit algorithm packs several panels side by side, and that's no longer needed. Instead, the board is a CSS grid whose tracks are `minmax(0, 1fr)`, so it always fills its box exactly and can't scroll.

What's left is in `app/admin/(dashboard)/panel/[id]/live/board.ts`, which is pure and unit-tested.

- **`fitBoard`:**
  - picks the text tier from how thick a booking block is: full ≥ 34 px, compact 20–33, dense < 20
  - checks the readable minimums: court column ≥ 36 px and hour row ≥ 9 px in `columns`; hour ≥ 36 px wide and court row ≥ 18 px tall in `rows`
  - when those minimums can't be met, splits courts and/or hours into the fewest evenly sized pages. A phone in `rows` layout pages the *hours* (e.g. 06–15 / 15–24), which court chunking alone couldn't fix.
- **`segmentsOf`:** a booking is **one** block across every half hour it holds. An open or maintenance hour is one block when both halves agree, otherwise two. A court whose status is `maintenance` shows every unbooked cell as maintenance, the same as Live Courts.
- **`hourWindow`:** the board runs from the earliest open hour of any court on the panel to the end of the latest. This replaces the spec's fixed 06:00–24:00, which only applied because the demo assumed those hours.
- **Booking block:**
  - booking no. (regular, never cut) → customer (bold, cut first) → total (bold)
  - two lines, one line or stacked, by the block's real size: `columns` = one court column wide; `rows` = the hours it spans
- **Header:**
  - shows panel name, date, branch, and "auto-refreshes every 30s"
  - chips for bookings / passed / remaining, counting each booking once
  - panel switcher (only when there's more than one panel), date ‹ Today ›, refresh, and **Edit panel** (only with `settings.manage`)
  - no revenue chip, because a venue TV is public
- **Pager:** "Screen too small for everything · page 1 of 2 · <courts / hours> · next in 15s", with ‹ ⏸ › controls. It appears only when there's more than one page.
- **Chrome:** the dashboard shell treats `/admin/panel/{id}/live` like `/admin/live-courts`: an icon rail, and a page pinned to the viewport height.
- **Read-only:** the screen has no booking or maintenance actions. Those stay on `/admin/live-courts`.
- **Shared code is read, not changed:** it reuses `isPastHour`, `isCurrentHour`, `useNow` and `localDateString` from `live-courts/shared.tsx`, and `getLiveCourtsSnapshot` on the server. Booking totals come from one extra lookup in `getPanelScreen`.

---

## 5. Phases

Each phase is checked before the next one starts. Nothing is committed.

1. **Migration:** checks in §3. ✅
2. **Service, `lib/core/panels.ts`:** zod schemas, list / get / create / update / soft delete, the screen read (reusing `getLiveCourtsSnapshot` for bookings, blocks and prices), and vitest unit tests. ✅ (`lib/core/panels.test.ts`, plus a dev-DB run: create, reorder, cross-branch rejected, rollback after delete, booking totals match the DB)
3. **API:** ✅ (`app/api/admin/panels/route.test.ts`)
   - `GET` / `POST` `/api/admin/panels`
   - `GET` / `PATCH` / `DELETE` `/api/admin/panels/[id]`
   - `GET /api/admin/panels/[id]/screen?date=`
4. **`/admin/panel`:** list, Add panel dialog (name, branch, layout), panel page with shared lists. ✅ Built.
   - "Panels" nav item for `settings.manage`.
   - Delete with a confirm dialog.
   - Back / Esc unsaved-changes bar, a browser prompt on reload with unsaved changes, and Retry on a failed save.
   - The browser's own Back button isn't intercepted.
5. **`/admin/panel/[id]/live`:** both layouts, no scrolling, page rotation fallback. ✅ Built, see §4.
6. **Verification:** tests, then a manual check in the real app at 1920×1080, 1366×768, 1280×720 and phone width. *Pending: needs the `pnpm dev` restart.*
7. **Docs:** bring this plan, `SPEC.md` and `docs/KNOWLEDGE.md` in line with what was built.

---

## 6. Open questions

1. ~~One panel or all panels?~~ **One panel only** (24 Oct 2026).
2. ~~Replace `/admin/live-courts`?~~ **No.** A new, separate page; `/admin/live-courts` stays as it is (24 Oct 2026).
3. ~~Panel page URL?~~ **Its own URL, `/admin/panel/[id]`** (24 Oct 2026).
4. ~~Production seed?~~ **No seed.** Every environment starts with no panels (24 Oct 2026).
