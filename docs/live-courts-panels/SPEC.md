# Live Courts Panels — Functional Spec

GSC Booking · Live Courts Panel Management
Status: design approved (demo in `reference/live-courts-demo.html`) · Last updated: 24 Oct 2026

> **24 Oct 2026: column count replaced by `layout`.** A panel now shows its courts either as **columns** (courts across, hours down) or as **rows** (courts down, hours across), with no "N per row" wrapping. Where this spec and the screenshots still say "columns per row", read **layout** instead. [`PLAN.md`](PLAN.md) adapts this spec to the codebase and takes precedence where they differ.

---

## 1. Summary

A **panel** is one live display (usually a TV at the venue). Each panel belongs to one **branch**. It shows a chosen set of that branch's **courts**, in a chosen order, in one of two **layouts**:

| Layout | Courts | Time |
|---|---|---|
| `columns` | across, one column per court | down, one row per hour |
| `rows` | down, one row per court | across, one column per hour |

There are two parts:

| Part | Who | What |
|---|---|---|
| **Live Courts screen** | Staff, venue TVs | Every panel's court calendar on one screen, with no scrolling. |
| **Panel management** | Admins | A list of panels, a full-screen panel page, and an Add panel form. |

Nothing here changes bookings, payments, prices or availability. Panels only control **which courts appear, where, and in what order**.

### Initial configuration (backward compatibility)

**No seed** (24 Oct 2026). The existing `/admin/live-courts` screen stays as it is and doesn't use panels, so nothing needs a panel on day one. Admins create panels in `/admin/panel`. See PLAN §3.

---

## 2. Data model

Adapt the names to the project's existing conventions and ORM. Reuse the existing `branches`, `courts` and `bookings` tables. Do not copy court or booking data.

```sql
-- One row per display panel
create table panels (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(trim(name)) between 1 and 40),
  branch_id     <existing branch id type> not null references branches(id),
  layout        text not null default 'columns' check (layout in ('columns', 'rows')),
  sort_order    int  not null default 0,        -- order of panels on the live screen and in the list
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Ordered court assignments
create table panel_courts (
  panel_id  uuid not null references panels(id) on delete cascade,
  court_id  <existing court id type> not null references courts(id),
  position  int  not null check (position >= 0),
  primary key (panel_id, court_id),             -- a court appears once per panel
  unique (panel_id, position) deferrable initially deferred
);
```

**Rules enforced in the service layer (and by a DB trigger if the project uses them):**

- A court can only be assigned to a panel of **the same branch**.
- A court can appear **at most once per panel**. The same court may appear on different panels.
- `branch_id` **cannot change** after creation. To show another branch, create a new panel.
- If a court is deleted or moves to another branch, it is **dropped from the live screen**. Its bookings are untouched. Clean up the assignment, or ignore it when reading.

**Migration:** create the tables, then seed Panel A and Panel B as in §1, in a way that can be run more than once safely (no duplicates on re-run).

---

## 3. API

REST shape shown here. Follow the project's existing style (NestJS controllers/DTOs, Next.js route handlers, or Supabase RPC, whichever exists).

| Method | Path | Body | Notes |
|---|---|---|---|
| `GET` | `/panels` | – | All panels, by `sort_order`, each with `courts: [{id, name, position}]`. |
| `GET` | `/panels/:id` | – | One panel with its courts. |
| `POST` | `/panels` | `{ name, branchId, layout }` | Creates a panel with **no courts**. Returns the panel. |
| `PATCH` | `/panels/:id` | `{ name?, layout?, courtIds? }` | `courtIds` is the **full ordered list**. It replaces the assignments **in one transaction**. |
| `GET` | `/panels/screen?date=YYYY-MM-DD[&panelId=]` | – | Panels plus each court's bookings for the date. Reuse the existing bookings query; do not write a new one. |

**Validation (return 400 with field errors):**

- `name`: required, trimmed, 1–40 characters.
- `branchId`: required, must exist.
- `layout`: required, `columns` or `rows`.
- `courtIds`: unique, every court exists and belongs to the panel's branch.

**Conflicts:** use `updatedAt` for optimistic locking (`409` if stale), if the project already does this elsewhere.

**Atomicity:** a failed `PATCH` must leave the saved panel unchanged. The client keeps the admin's unsaved draft and shows the error.

---

## 4. Panel management UI

The demo puts both views on the same route. Opening a panel covers the whole viewport; **Back** returns to the list.

### 4.1 Panel list (`07-panel-list.png`, `19-panel-list-three-panels.png`)

- Header: title **LIVE PANELS**, a short description, **Add panel** (secondary), **Open live screen** (primary).
- A table-style list with columns **Panel · Branch · Courts · Layout ("Columns" / "Rows") · Status (LIVE / NEW) · ›**.
- The whole row is clickable and opens the panel. No coloured stripes on rows.
- On a phone (≤ 640 px): the column headings hide, and each row shows the name with "Branch · N courts · Columns/Rows" underneath.

### 4.2 Add panel form (`12`, `13`, `14`)

- A modal dialog with three fields **only**: **Panel name**, **Branch** (select, showing the court count), **Layout** (Columns / Rows, a two-option toggle).
- Inline validation on submit. Focus moves to the first invalid field.
- **Create panel** saves straight away, then opens the new panel's full-screen page with no courts yet (`15`). A toast says "<name> created · now add its courts".
- Esc or Cancel closes the form.

### 4.3 Panel page, full screen (`08`–`11`, `15`, `17`, `18`)

**Top bar:** **‹ Panels** back button · panel name (an inline input, click to rename) · branch chip (read-only) · **Layout** Columns / Rows toggle · **Discard** (only when there are changes) · **Save changes** (disabled when there are no changes or the name is invalid; shows "Saved" when clean, "Saving…" while saving).

**Body:** one line of help text, then **two shared lists** (the SortableJS "Shared lists" pattern):

| Left | Right |
|---|---|
| **Available · Branch X** — this branch's courts not on the panel, in branch order. Dashed items. Empty text: "Every Branch X court is on this panel". | **On this panel** — numbered 01, 02, … This order is the live-screen order. Empty text: "Drag courts here". |

- Drag **within the right list** to reorder. Drag **across** to add or remove.
- Every item also has a button for keyboard and touch users: **+** (add) on the left, **×** (remove) on the right.
- Drag feedback: a ghost placeholder (indigo tint, dashed) and a lifted item with a shadow (`09`).
- Nothing is saved until **Save changes** is clicked. The live screen keeps showing the saved layout until then.
- **Back with unsaved changes** shows an in-page bar: "You have unsaved changes to <panel>." **Keep editing** / **Discard and go back** (`11`). Esc does the same as Back.
- **Save failed:** a red bar says "Couldn't save <panel>. The live screen still shows the last saved layout. Your changes are kept here." with **Retry save**.
- The panel page has **no** layout-preview section and **no** demo toggles.

---

## 5. Live Courts screen

### 5.1 Hard requirements

- **No scrolling**, vertical or horizontal: not on the page, and not inside any calendar. No nested scroll containers.
- Every panel shown at once, whenever readable sizes allow (see §5.4 for the fallback).
- Re-fits automatically when the viewport changes, or when panels, courts or layouts change.
- Each panel keeps its configured **layout** and **court order**.
- Bookings stay on the correct court with their real time and status. Existing booking interactions (click to open, etc.) keep working.

### 5.2 Layout (`01`–`03`, `20`, `21`)

- **Header** (one compact strip): title **LIVE COURTS**, date and "auto-refreshes every 30s", summary chips (**bookings today · passed · remaining · revenue**, counting each court once even if it's on several panels), panel filter (**All panels** / a single panel), date ‹ ›, refresh, **Edit panels**, and the colour key (Open, Booked, Maintenance, Hour passed, Passed · booked).
- **Board:** panels are packed into side-by-side columns. Each panel is one block, with no wrapping:
  - **`columns`:** a time column on the left, one column per court, one row per hour.
  - **`rows`:** a court-name column on the left, one row per court, one column per hour, with the hours as a header along the top.
  - Hours come from the branch's open hours (06:00–24:00 in the demo).
- **Panel card:** coloured left edge, name in the display font, and meta "Branch · N courts". The name never gets cut; the meta line does.

### 5.3 Fit algorithm

Implementation: `reference/fit-layout.ts`.

1. Turn each panel into an item. A `columns` panel is (courts wide × hours tall). A `rows` panel is (hours wide × courts tall). *`reference/fit-layout.ts` only models the `columns` direction, with wrapping. Extend it for `rows` and drop the wrapping (PLAN §4).*
2. Try every way to split the ordered panel list into 1…P side-by-side columns, keeping panel order.
3. For each split, work out the **hour-row height** (`slot`), shared by all columns, and the **court column width** (`cell`). Each layout column's width is in proportion to its widest panel's column count.
4. Score = `min(slot / 26, cell / 100)`. Keep the best split.
5. Size tiers come from `slot`:
   - **full**: ≥ 34 px
   - **compact**: 20–33 px
   - **dense**: < 20 px
6. **Readable minimum:** `slot ≥ 9 px` and `cell ≥ 36 px`. Below that, see §5.4.
7. Cap `slot` at 64 px, so very large screens don't get huge rows.

### 5.4 Overflow fallback (`04-live-phone-rotating-pages.png`)

If even the best layout isn't readable:

1. Split any panel that can't fit on its own into chunks of rows (labelled "rows 1–2 of 3").
2. Group panels and chunks into **pages**, as many as fit on each.
3. Change page every **15 s**. A pager reads "Screen too small for everything · page 1 of 2 · next in 15s", with ‹ › and pause/resume buttons.
4. The pager **only takes space when it's needed** (re-measure the board after showing it).

### 5.5 Slot and booking rendering

| State | Look | Content |
|---|---|---|
| Open | green tint `#E7F3EA`, border `#9CCFA9` | Price only (`$12.00` full / `$12` compact), lighter text. The hour is already in the time column. |
| Maintenance | orange `#FDEFD9` / `#F3C27A` | "Maintenance" (or "Maint." when narrow) |
| Hour passed | grey `#F4F4F5` | price, muted |
| Booked | red tint `#FCE8E8`, border `#F2B8B8`, text `#7F1D1D` | **one block spanning the whole booking** (see below) |
| Passed · booked | grey diagonal stripes | same block format, muted |
| Current hour | indigo **NOW** pill in the time column, indigo inner ring on that hour's slots and on the booking happening now |

**Booking block format, the same everywhere:** booking **no.** (regular) → **customer name** (bold) → **total price** (bold).

- Room for 2+ lines and a wide court column (≥ 118 px): `GSC-0701 ··· $24.00` on top, **Chan Sopheak** below.
- One line, wide: `GSC-0701 · Chan Sopheak ··· $24.00`.
- Narrow court column: stacked `GSC-0701` / **Chan Sopheak** / **$24.00**, keeping as many lines as fit.
- The **booking no. is never cut**. The customer name is cut with "…" first.
- Tooltip / `title` / accessible label: court · no. · customer · time range · total.
- Total = the booking's real amount from the existing booking/payment data. (The demo sums $12/h before 17:00 and $18/h after, as stand-in data.)

**Court header text by width:** ≥ 150 px "Badminton Court 1" plus the sport tag (e.g. BADMINTON-L); ≥ 80 px "Court 1"; otherwise "C1".

### 5.6 Mapping to Full Calendar

Keep the project's existing Full Calendar setup. For each row block of a panel:

- `resourceTimeGridDay` (or the resource view the project already uses), with `resources` = the courts in that row and `resourceOrder: 'position'`.
- `slotMinTime: '06:00'`, `slotMaxTime: '24:00'`, `slotDuration: '01:00'`, `allDaySlot: false`, `headerToolbar: false`, `nowIndicator: true`.
- `height` = the computed block height in px (`headH + 18 × slot + gaps`), `expandRows: true`, so the calendar never scrolls internally.
- `eventContent` renders the booking block format from §5.5. Use `eventClassNames` for status colours.
- Open, maintenance and passed hours use whatever the project already uses (background events / `slotLaneClassNames` / custom content).
- Use one shared date and auto-refresh timer for every calendar instance, not one each.
- Recalculate on `ResizeObserver` of the board, panel config changes, filter changes and font load. Calling `setOption('height', …)` or re-rendering is fine.

### 5.7 Optional / demo-only

- The **screen-size selector** ("Fit this window / 1920 × 1080 (TV) / 1366 × 768 / …") exists for QA. Keep it behind a dev flag or leave it out.
- The "demo data" label and the stand-in prices and customers are demo-only.

---

## 6. Visual tokens (from the existing GSC admin)

| Token | Value | Use |
|---|---|---|
| Page bg | `#F7F7F8` | app background |
| Surface | `#FFFFFF` | cards, lists |
| Ink / muted | `#18181B` / `#52525B` | text |
| Line | `#E4E4E7` | borders |
| Indigo | `#4F46E5` (ink `#3730A3`, soft `#EEF2FF`) | primary buttons, active nav, NOW |
| Tag | `#EEEAFE` / `#5B3FD6` | BADMINTON-L, branch chip |
| Display font | Oswald 600–700, uppercase | page titles, panel names, big numbers |
| Body font | Inter 400–700 | everything else |

Use the project's existing components and tokens where they exist. These values match the current Live Courts screen.

---

## 7. Acceptance criteria

1. Admins can create a panel with name, branch and layout (columns / rows). Validation blocks bad input.
2. Admins can assign, remove and reorder courts with drag and drop between the two lists, or with the +/× buttons.
3. Only courts of the panel's branch can be assigned, each at most once per panel.
4. Name, layout, assignments and order persist across refresh and restart.
5. `/admin/live-courts` is unchanged: same screen, same behaviour.
6. The Live Courts screen has **no scrollbars** at 1920×1080, 1366×768, 1280×720 or phone width, with 2 or 3 panels.
7. The layout controls direction: `columns` puts courts across, and `rows` puts courts down.
8. Booking blocks always show the booking no., plus the customer and price when they fit, all on the correct court and time.
9. When content can't fit readably, pages rotate instead of scrolling.
10. Booking, payment and reservation behaviour is unchanged. No booking rows are written by this feature.

## 8. Test plan (minimum)

- **Unit:** fit algorithm (`fit-layout.ts`) — the Panel A + B default at 1920×1080 gives 1 page and the full tier; a phone viewport gives ≥ 2 pages; a `rows` panel and a `columns` panel are each sized on the right axis; tier boundaries.
- **Unit/service:** validation (name, branch, layout "grid" / "" / missing), cross-branch court rejected, duplicate court rejected, `PATCH` replace is atomic (a simulated failure leaves the saved panel unchanged).
- **API/integration:** create → assign → reorder → refresh shows the same order. Migration seeds A/B, and re-running it adds nothing.
- **E2E (Playwright):** reorder and save, then reload. Unsaved changes → Back shows the confirm bar. A failed save shows Retry and keeps the draft. The live screen has `document.scrollingElement.scrollHeight <= innerHeight` and no element with `scrollHeight > clientHeight` inside the board, at the 4 viewports above.
- **Regression:** existing booking flows and calendar interactions still pass.
