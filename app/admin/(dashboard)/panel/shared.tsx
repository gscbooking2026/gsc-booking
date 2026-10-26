"use client";

import { cn } from "@/lib/utils";

/** Mirrors PANEL_COLUMNS_MIN / MAX / DEFAULT in lib/core/panels.ts. */
export const COLUMNS_MIN = 1;
export const COLUMNS_MAX = 8;
export const COLUMNS_DEFAULT = 4;

/** `GET /api/admin/panels[/:id]` — bigints arrive as strings (see lib/prisma.ts). */
export type Panel = {
  id: string;
  name: string;
  /** How many court columns the live screen shows at once. */
  layout: number;
  seqNo: number;
  isActive: boolean;
  branchId: string;
  branch: { id: string; name: string };
  courts: { id: string; code: string; position: number }[];
  updatedAt: string | null;
};

/** The slice of `GET /api/admin/courts` the panel pages use. */
export type BranchCourt = {
  id: string;
  code: string;
  branchId: string;
  isActive: boolean;
};

/** "4 columns" — how the count reads in the list. */
export function columnsLabel(count: number) {
  return `${count} ${count === 1 ? "column" : "columns"}`;
}

/** LIVE once it has something to show; NEW until its first court is added. */
export function panelStatus(panel: Pick<Panel, "courts">) {
  return panel.courts.length > 0 ? "live" : "new";
}

export function PanelStatusBadge({ panel }: { panel: Pick<Panel, "courts"> }) {
  const live = panelStatus(panel) === "live";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase",
        live ? "bg-[#E7F3EA] text-[#1F7A3A]" : "bg-[#EEF2FF] text-[#3730A3]",
      )}
    >
      {live ? <span className="h-1.5 w-1.5 rounded-full bg-[#22A04B]" /> : null}
      {live ? "Live" : "New"}
    </span>
  );
}

/** The Columns field is typed as text so it can be cleared mid-edit; this checks
 *  it the way panelCreateSchema / panelUpdateSchema will. */
export function columnsError(value: string) {
  const columns = Number(value);
  if (!value.trim() || !Number.isInteger(columns)) return "Enter how many columns";
  if (columns < COLUMNS_MIN || columns > COLUMNS_MAX) return `Columns must be ${COLUMNS_MIN}–${COLUMNS_MAX}`;
  return null;
}
