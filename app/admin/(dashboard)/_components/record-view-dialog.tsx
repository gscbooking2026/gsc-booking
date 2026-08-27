"use client";

import type { ReactNode } from "react";
import { filter, groupBy, map } from "lodash-es";
import { Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * One row of the detail grid.
 * - `wide` spans both columns — for prose or lists that read badly half-width.
 * - `section` puts the field under a labelled heading; ungrouped fields come first.
 * - `meta` moves the field out of the grid and into the muted footer line —
 *   who created the record and when, which is context rather than content.
 */
export type ViewField = {
  label: string;
  value: ReactNode;
  wide?: boolean;
  section?: string;
  meta?: boolean;
};

/** Shown as a pill next to the title, so a record's state reads at a glance
 *  instead of being one more label/value pair in the grid. */
export type ViewStatus = { label: string; tone: "positive" | "warning" | "neutral" };

const TONE_CLASSES: Record<ViewStatus["tone"], string> = {
  positive: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  warning: "bg-[#FCEFD8] text-[#B5731B] hover:bg-[#FCEFD8]",
  neutral: "bg-[#EFEDE7] text-[#6B685F] hover:bg-[#EFEDE7]",
};

/**
 * Detail view for a single record. Every manage list shows a trimmed set of
 * columns, so this is where the rest of a row lives — same shape everywhere
 * instead of a bespoke detail view per entity, the way DeletedItemsSheet covers
 * restore for all of them.
 *
 * Deleting also lives here rather than on the row: it takes opening the record and
 * seeing what it holds before the confirm prompt appears, instead of a stray click
 * on a dense table.
 */
export function RecordViewDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  status,
  fields,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  subtitle?: ReactNode;
  status?: ViewStatus | null;
  fields: ViewField[];
  /** Omit on records that can't be deleted from their list (roles, maintenance windows). */
  onDelete?: () => void;
}) {
  const meta = filter(fields, (f) => f.meta === true);
  const body = filter(fields, (f) => !f.meta);
  const sections = groupBy(body, (f) => f.section ?? "");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader className="gap-1 pr-8">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="text-[15px]">{title}</DialogTitle>
            {status ? <Badge className={TONE_CLASSES[status.tone]}>{status.label}</Badge> : null}
          </div>
          {subtitle ? <DialogDescription className="text-[12.5px]">{subtitle}</DialogDescription> : null}
        </DialogHeader>

        <div className="-mx-1 max-h-[60vh] space-y-4 overflow-y-auto px-1">
          {map(Object.entries(sections), ([heading, sectionFields]) => (
            <section key={heading} className="space-y-2">
              {heading ? (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#8A8598]">{heading}</span>
                  <span className="h-px flex-1 bg-[#E4E1DA]" />
                </div>
              ) : null}
              <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                {map(sectionFields, (field) => (
                  <div
                    key={field.label}
                    className={`border-b border-[#F0EEE9] py-2 ${field.wide ? "sm:col-span-2" : ""}`}
                  >
                    <dt className="text-[11.5px] text-[#8A8598]">{field.label}</dt>
                    <dd className="mt-0.5 text-[13.5px] text-[#3A382F]">
                      {isEmpty(field.value) ? <span className="text-[#B3AFA5]">Not set</span> : field.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>

        {meta.length ? (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-[#8A8598]">
            {map(meta, (field) => (
              <span key={field.label}>
                {field.label} {isEmpty(field.value) ? "—" : field.value}
              </span>
            ))}
          </p>
        ) : null}

        <DialogFooter showCloseButton>
          {onDelete ? (
            <Button variant="destructive" onClick={onDelete} className="sm:mr-auto">
              <Trash2 className="h-4 w-4" />
              Delete
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function isEmpty(value: ReactNode) {
  return value == null || value === "";
}
