# Implementation Prompt — Live Courts Panels

Copy everything below the line into Claude Code (or hand it to a developer), with this `docs/live-courts-panels/` folder in the repository.

---

You are implementing the **Live Courts Panels** feature in the GSC Booking codebase. The design is final and approved. Everything you need is in `docs/live-courts-panels/`:

- `PLAN.md` — the reviewed plan for this codebase (24 Oct 2026): real schema, routes, decisions, open questions. **Where it differs from SPEC.md, PLAN.md wins.** In particular, column count is replaced by `layout` (`columns` / `rows`), so ignore "columns per row" below.
- `SPEC.md` — functional spec: data model, API, UI behaviour, fit algorithm, acceptance criteria and test plan.
- `screenshots/` — 21 screenshots of the approved design (the index is in `README.md`). Match them.
- `reference/live-courts-demo.html` — a working single-file demo of every screen. Open it in a browser to see the exact behaviour (drag and drop, validation, unsaved-changes prompt, fitting the live screen, page rotation).
- `reference/fit-layout.ts` — a tested, framework-agnostic implementation of the no-scroll layout algorithm. Port it in, then adjust its pixel constants to the real components.

## What to build

1. **Panels data:** `live_panels` (name, branch, column_count 1–12, sort_order) and `live_panel_courts` (panel, court, position). Reuse the existing `branches`, `courts` and `bookings`. Never duplicate court or booking data. Write a migration that can be re-run safely and seeds:
   - Panel A — Branch A — Courts 1–10 — 10 per row
   - Panel B — Branch B — Courts 1–2 — 2 per row
2. **API:** list, get, create (`name`, `branchId`, `columnCount` → no courts), update (`name?`, `columnCount?`, `courtIds?` as the full ordered list, replaced atomically in a transaction), and a screen endpoint (panels + courts + that date's bookings, using the **existing** bookings query). Validate as in SPEC §3. Courts must belong to the panel's branch, with no duplicates. The branch can't be changed after creation.
3. **Panel management UI**, on the existing route:
   - **Panel list** (a table-style list, no coloured stripes) with **Add panel** and **Open live screen**.
   - **Add panel** modal: **only** name, branch and columns per row. On create, open the new panel.
   - **Full-screen panel page** on the same route. Top bar: **‹ Panels** back, inline name edit, branch chip, columns per row − / + , Discard, **Save changes**. Body: **two shared lists**, **Available · Branch** on the **left** and **On this panel** (numbered, in live order) on the **right**. Drag between and within them; +/× buttons as a keyboard and touch alternative. Warn about unsaved changes on Back or Esc. On save failure, keep the draft and show Retry.
   - Use SortableJS's "shared lists" (`group`) behaviour, or the drag-and-drop library the project already uses, if it supports moving items between lists.
4. **Live Courts screen** (rework the existing one):
   - It must **never scroll** — not the page, and not inside any Full Calendar. Every panel is visible at once, sized from the viewport with the fit algorithm.
   - Each panel follows its column count and court order. Uneven last rows keep column widths.
   - If content can't stay readable, rotate pages every 15 s (with a pager and pause). Don't scroll.
   - Booking blocks span their whole booking and always show **booking no. (regular) → customer name (bold) → total price (bold)**. The booking no. is never cut. Open slots show only the price, because the hour is already in the time column.
   - Keep the existing Full Calendar setup and booking interactions: one calendar per panel row, with `height` taken from the fit algorithm and `expandRows`. See SPEC §5.6.
   - Use the existing GSC admin styling: the icon rail, condensed uppercase titles, indigo primary, and the Open/Booked/Maintenance/Passed slot colours. See SPEC §6.

## How to work

1. **Inspect first.** Before writing code, find and summarise:
   - the existing Live Courts page and its Full Calendar config
   - the branch, court and booking models
   - any existing panel or display settings
   - API conventions, the UI component library, the drag-and-drop library, the test setup
   
   If anything conflicts with SPEC.md, list the conflicts and propose how to resolve them. Don't silently diverge.
2. **Reuse** the existing components, services, DTOs and styles. Add no new dependency unless nothing in the project covers it. SortableJS is the only expected candidate.
3. **Don't touch** booking, payment, pricing or reservation logic. This feature only reads bookings.
4. Build in this order, and run the tests after each step:
   1. migration + seed
   2. service and validation + unit tests
   3. API + integration tests
   4. panel list / Add panel / panel page
   5. live screen fit + Full Calendar integration
   6. E2E tests
5. **Verify** against every item in SPEC §7, using the tests in SPEC §8. That includes Playwright checks that the live screen has no scrollbars at **1920×1080, 1366×768, 1280×720 and 390×844**, with the default 2 panels and with a third panel (6 courts, 4 per row). Compare against the matching screenshots.
6. **Report back** with:
   - files changed
   - migrations
   - API changes
   - implementation decisions, and any departure from the spec with the reason
   - test results
   - anything you couldn't verify

## Notes

- Demo-only items are **not** part of the product: the "demo data" label, the stand-in customer names and prices (use real booking data, and the real paid total for the price), and the screen-size selector (keep it behind a dev flag at most).
- Pixel constants in `fit-layout.ts` must match the real CSS. If you change paddings or gaps, update the constants too, or measure them at runtime.
- Full Calendar resource views may need the premium plugin. Use whatever the project already has licensed.
