"use client";

import { Columns3, Rows3 } from "lucide-react";
import { map } from "lodash-es";
import { cn } from "@/lib/utils";

export type PanelLayout = "columns" | "rows";

/** `GET /api/admin/panels[/:id]` — bigints arrive as strings (see lib/prisma.ts). */
export type Panel = {
  id: string;
  name: string;
  layout: PanelLayout;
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

export const LAYOUT_LABEL: Record<PanelLayout, string> = { columns: "Columns", rows: "Rows" };

/** What each layout looks like, in the words staff see under the toggle. */
export const LAYOUT_HINT: Record<PanelLayout, string> = {
  columns: "Courts across, hours down",
  rows: "Courts down, hours across",
};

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

/** Two-option segmented control — the only layout choice a panel has. */
export function LayoutToggle({
  value,
  onChange,
  id,
  invalid,
}: {
  value: PanelLayout | null;
  onChange: (layout: PanelLayout) => void;
  id?: string;
  invalid?: boolean;
}) {
  return (
    <div
      id={id}
      role="radiogroup"
      aria-label="Layout"
      aria-invalid={invalid || undefined}
      className={cn(
        "inline-flex rounded-lg border bg-white p-0.5",
        invalid ? "border-destructive" : "border-[#E4E1DA]",
      )}
    >
      {map(["columns", "rows"] as const, (layout) => {
        const Icon = layout === "columns" ? Columns3 : Rows3;
        const selected = value === layout;
        return (
          <button
            key={layout}
            type="button"
            role="radio"
            aria-checked={selected}
            title={LAYOUT_HINT[layout]}
            onClick={() => onChange(layout)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors",
              selected ? "bg-[#1E3FBF] text-white" : "text-[#4A4757] hover:bg-[#F5F6F8]",
            )}
          >
            <Icon className="h-4 w-4" />
            {LAYOUT_LABEL[layout]}
          </button>
        );
      })}
    </div>
  );
}
