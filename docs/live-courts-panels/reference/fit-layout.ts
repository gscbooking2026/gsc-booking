/**
 * Live Courts — fit algorithm (reference implementation, framework-agnostic).
 *
 * Packs every panel onto a fixed-size board without scrolling.
 * A panel's courts are split into rows of `columns` courts; each row is a calendar
 * block (time gutter + one column per court, one row per hour).
 *
 * Pixel constants mirror the reference demo's CSS (panel padding, borders, gaps).
 * Replace them with values measured from your real components.
 */

export interface PanelInput {
  id: string;
  name: string;
  courtIds: string[];   // ordered
  columns: number;      // columns per row, 1..12
}

export interface LayoutItem {
  panel: PanelInput;
  /** columns used for width weighting (1 for an empty panel) */
  c: number;
  /** court ids per row block */
  groups: string[][];
  /** "rows 1–2 of 3" when a panel is split across pages */
  label: string;
}

export interface Layout {
  /** side-by-side layout columns, each a vertical stack of items */
  cols: LayoutItem[][];
  /** width weight of each layout column (widest panel's column count) */
  weights: number[];
  /** px per court column unit (cell width + gap) */
  unit: number;
  /** hour-row height in px (shared by every block), capped */
  slot: number;
  /** court column width in px */
  cell: number;
  /** court-header row height in px */
  headH: number;
  tier: 'full' | 'compact' | 'dense';
  score: number;
}

export const L = {
  HOURS: 18,         // 06:00–24:00
  GAP: 10,           // gap between panels / layout columns
  COL_FIX_W: 60,     // per layout column: panel border+padding (20) + time gutter (40)
  CELL_GAP: 3,       // gap between court columns and hour rows
  PANEL_FIX_H: 40,   // panel border + padding + title row + title gap
  BLOCK_FIX_H: 60,   // per row block: gap above (6) + 18 row gaps (54)
  EMPTY_H: 50,       // body of a panel with no courts
  MIN_SLOT: 9,       // readable minimum hour-row height
  MIN_CELL: 36,      // readable minimum court column width
  MAX_SLOT: 64,      // don't grow rows past this on huge screens
  HEAD_FULL: 30,
  HEAD_DENSE: 22,
};

export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export function itemsFor(panels: PanelInput[]): LayoutItem[] {
  return panels.map(p => ({
    panel: p,
    c: p.courtIds.length ? p.columns : 1,
    groups: p.courtIds.length ? chunk(p.courtIds, p.columns) : [],
    label: '',
  }));
}

function evaluate(cols: LayoutItem[][], W: number, H: number, headH: number): Layout {
  const k = cols.length;
  const weights = cols.map(col => Math.max(1, ...col.map(it => (it.groups.length ? it.c : 1))));
  const avail = W - (k - 1) * L.GAP - k * L.COL_FIX_W;
  const unit = avail / weights.reduce((a, b) => a + b, 0);

  let slot = Infinity;
  let anyCourts = false;
  for (const col of cols) {
    let fixed = (col.length - 1) * L.GAP;
    let units = 0;
    for (const it of col) {
      if (it.groups.length) {
        anyCourts = true;
        fixed += L.PANEL_FIX_H + it.groups.length * (L.BLOCK_FIX_H + headH);
        units += it.groups.length * L.HOURS;
      } else {
        fixed += L.PANEL_FIX_H + L.EMPTY_H;
      }
    }
    const s = units ? (H - fixed) / units : H - fixed >= 0 ? Infinity : -1;
    slot = Math.min(slot, s);
  }
  if (!anyCourts) slot = slot < 0 ? -1 : L.MAX_SLOT;

  const cell = unit - L.CELL_GAP;
  const capped = Math.floor(Math.min(slot, L.MAX_SLOT));
  return {
    cols, weights, unit, cell, headH,
    slot: capped,
    tier: capped >= 34 ? 'full' : capped >= 20 ? 'compact' : 'dense',
    score: Math.min(slot / 26, cell / 100),
  };
}

/** All ways to split n ordered items into k contiguous, non-empty groups. */
function partitions(n: number, k: number): Array<Array<[number, number]>> {
  const res: Array<Array<[number, number]>> = [];
  const rec = (start: number, left: number, acc: Array<[number, number]>) => {
    if (left === 1) { res.push([...acc, [start, n]]); return; }
    for (let e = start + 1; e <= n - (left - 1); e++) rec(e, left - 1, [...acc, [start, e]]);
  };
  rec(0, k, []);
  return res;
}

/** Best side-by-side arrangement for these items (keeps panel order). 2^(P-1) candidates. */
export function bestLayout(items: LayoutItem[], W: number, H: number): Layout {
  let best: Layout | null = null;
  for (let k = 1; k <= items.length; k++) {
    for (const parts of partitions(items.length, k)) {
      const cols = parts.map(([a, b]) => items.slice(a, b));
      let r = evaluate(cols, W, H, L.HEAD_FULL);
      if (r.slot < 20) r = evaluate(cols, W, H, L.HEAD_DENSE);
      if (!best || r.score > best.score + 1e-9) best = r;
    }
  }
  return best!;
}

export const fits = (r: Layout | null): boolean => !!r && r.slot >= L.MIN_SLOT && r.cell >= L.MIN_CELL;

/**
 * Returns one layout per page. One page = everything fits.
 * Otherwise oversized panels are split by rows and items are grouped greedily into pages
 * (the UI rotates pages every 15 s instead of scrolling).
 */
export function paginate(items: LayoutItem[], W: number, H: number): Layout[] {
  const all = bestLayout(items, W, H);
  if (fits(all)) return [all];

  const pieces: LayoutItem[] = [];
  for (const it of items) {
    if (!it.groups.length || fits(bestLayout([it], W, H))) { pieces.push(it); continue; }
    let per = it.groups.length;
    while (per > 1 && !fits(bestLayout([{ ...it, groups: it.groups.slice(0, per) }], W, H))) per--;
    for (let i = 0; i < it.groups.length; i += per) {
      const g = it.groups.slice(i, i + per);
      const label = g.length === 1 ? `row ${i + 1} of ${it.groups.length}` : `rows ${i + 1}–${i + g.length} of ${it.groups.length}`;
      pieces.push({ ...it, groups: g, label });
    }
  }

  const pages: LayoutItem[][] = [];
  let cur: LayoutItem[] = [];
  for (const pc of pieces) {
    const trial = [...cur, pc];
    if (!cur.length || fits(bestLayout(trial, W, H))) cur = trial;
    else { pages.push(cur); cur = [pc]; }
  }
  if (cur.length) pages.push(cur);
  return pages.map(pg => bestLayout(pg, W, H));
}

/** Pixel width of layout column j, and the court column width for an item in it. */
export const columnWidth = (r: Layout, j: number) => Math.floor(L.COL_FIX_W + r.weights[j] * r.unit);
export const cellWidth = (colW: number, c: number) => (colW - L.COL_FIX_W - c * L.CELL_GAP) / c;
/** Pixel height of one row block (pass to Full Calendar `height`). */
export const blockHeight = (r: Layout) => r.headH + L.HOURS * r.slot + (L.HOURS) * L.CELL_GAP;
