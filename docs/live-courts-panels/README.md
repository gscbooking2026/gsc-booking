# Live Courts Panels — GSC Booking

Design hand-off for **Live Courts Panel Management** and the **non-scrolling Live Courts screen**.

| File | What it is |
|---|---|
| [`IMPLEMENTATION_PROMPT.md`](IMPLEMENTATION_PROMPT.md) | A ready-to-paste prompt for Claude Code or a developer, to implement the feature end to end. |
| [`SPEC.md`](SPEC.md) | Functional spec: data model, API, UI behaviour, fit algorithm, acceptance criteria, test plan. |
| [`reference/live-courts-demo.html`](reference/live-courts-demo.html) | The approved clickable demo. Open it in a browser; it needs internet for fonts and SortableJS. |
| [`reference/fit-layout.ts`](reference/fit-layout.ts) | Reference no-scroll layout algorithm, framework-agnostic and tested. |
| [`screenshots/`](screenshots) | 21 captures of every screen and state (below). |

Screenshots use demo data (Fri 23 Oct 2026, current hour 09:00). They were captured at 2× pixel density.

## Live Courts screen

| # | Screen | Shows |
|---|---|---|
| 01 | ![](screenshots/01-live-1920x1080.png) | **1920×1080 (TV):** Panel A (10 courts, 10 per row) + Panel B (2, 2 per row), full detail, no scroll |
| 02 | ![](screenshots/02-live-1366x768.png) | **1366×768:** same panels, compact tier |
| 03 | ![](screenshots/03-live-1280x720.png) | **1280×720:** compact tier, booking blocks stack no. / customer / price in narrow columns |
| 04 | ![](screenshots/04-live-phone-rotating-pages.png) | **Phone 390×844:** too small for everything, so pages rotate every 15 s with a pager |
| 05 | ![](screenshots/05-live-single-panel-filter.png) | Panel filter showing **Panel B** only |
| 06 | ![](screenshots/06-live-tv-preview-scaled.png) | QA preview: the 1920×1080 layout scaled into a smaller window (dev-only selector) |
| 16 | ![](screenshots/16-live-with-empty-new-panel.png) | A new panel with no courts shows an empty card |
| 20 | ![](screenshots/20-live-three-panels-1920x1080.png) | **3 panels at 1920×1080:** Panel C has 6 courts at 4 per row, so its rows are 4 + 2 |
| 21 | ![](screenshots/21-live-three-panels-1280x720.png) | 3 panels at 1280×720: dense tier, still no scroll |

## Panel management

| # | Screen | Shows |
|---|---|---|
| 07 | ![](screenshots/07-panel-list.png) | Panel list: Panel · Branch · Courts · Layout · Status |
| 08 | ![](screenshots/08-panel-detail.png) | Full-screen panel page: **Available** (left) and **On this panel** (right) |
| 09 | ![](screenshots/09-panel-detail-dragging.png) | Dragging a court within the list: ghost placeholder |
| 10 | ![](screenshots/10-panel-detail-unsaved-changes.png) | A court removed: Discard and **Save changes** enabled |
| 11 | ![](screenshots/11-panel-detail-leave-confirm.png) | Back with unsaved changes: Keep editing / Discard and go back |
| 12 | ![](screenshots/12-add-panel-form.png) | Add panel: name, branch, columns per row only |
| 13 | ![](screenshots/13-add-panel-validation.png) | Add panel validation errors |
| 14 | ![](screenshots/14-add-panel-filled.png) | Add panel filled in: Panel C · Branch A · 4 per row |
| 15 | ![](screenshots/15-new-panel-detail-empty.png) | New panel opens with no courts yet |
| 17 | ![](screenshots/17-new-panel-detail-courts-added.png) | Six courts added to Panel C |
| 18 | ![](screenshots/18-panel-saved-toast.png) | Saved: confirmation toast |
| 19 | ![](screenshots/19-panel-list-three-panels.png) | List with the new panel (NEW status) |

## Key decisions

- **Panels are display-only configuration.** They never change bookings, payments or prices.
- **Layout is columns or rows** (changed 24 Oct 2026, replacing "columns per row"): `columns` = courts across and hours down; `rows` = courts down and hours across. Screenshots that say "N per row" predate this change. See [`PLAN.md`](PLAN.md).
- **The live screen never scrolls.** It fits the viewport, then rotates pages as a last resort.
- **Booking blocks always read the same way:** no. → **customer** → **price**. The booking no. is never cut.
- **Panel page = two shared lists** with drag and drop, plus +/× buttons for keyboard and touch.
