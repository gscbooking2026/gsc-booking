"use client";

import { Fragment, type ReactNode } from "react";
import { filter, fromPairs, map, some } from "lodash-es";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type FilterChip = { value: string; label: string };

/** Every chip row starts with this, so callers only list their real statuses. */
export const ALL_CHIP: FilterChip = { value: "all", label: "All" };

/** The value `status` takes while the restore view is showing. Not a status the
 *  records themselves carry — a deleted record is filtered out of the list the
 *  other chips describe, which is why it gets its own chip and its own view. */
export const DELETED_CHIP: FilterChip = { value: "deleted", label: "Deleted" };

/**
 * Status chips + search shared by every manage list. Filtering itself stays in the
 * page — each list searches different fields and some chips (Today, Ended) are
 * derived rather than a plain status match — so this component only owns the
 * control's look and its two values.
 *
 * Search is optional: lists with no status enum still use this bar to carry the
 * All/Deleted pair, and rendering an empty search row under two chips would be
 * furniture.
 */
export function ManageFilterBar({
  chips,
  status,
  onStatusChange,
  counts,
  search,
  onSearchChange,
  searchPlaceholder,
  searchExtra,
  meta,
  showDeleted = false,
}: {
  chips: FilterChip[];
  status: string;
  onStatusChange: (value: string) => void;
  /** How many records sit behind each chip, keyed by chip value plus "all".
   *  Build it with `chipCounts` so a badge can't disagree with its chip. A chip
   *  missing from this map simply renders without a badge. */
  counts?: Record<string, number>;
  search?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  /** More filters beside the search box — Bookings' branch, sport and
   *  created range. */
  searchExtra?: ReactNode;
  /** Right-hand note — the sort order, or a filtered-count line. */
  meta?: ReactNode;
  /** Appends the Deleted chip, which swaps the list for the restore view. */
  showDeleted?: boolean;
}) {
  // Search and the sort note describe the live list, not the restore view, so
  // they step aside rather than sit there inert while Deleted is picked.
  const inDeletedView = status === DELETED_CHIP.value;
  const searchable = onSearchChange !== undefined && !inDeletedView;
  return (
    <div className="mb-4 overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
        {map([ALL_CHIP, ...chips, ...(showDeleted ? [DELETED_CHIP] : [])], (chip) => {
          const active = status === chip.value;
          const count = counts?.[chip.value];
          return (
            <Fragment key={chip.value}>
              {/* Deleted isn't one of the list's statuses, so it sits past a rule
                  rather than reading as another slice of the same set. */}
              {chip === DELETED_CHIP ? <span className="h-5 w-px bg-[#E4E1DA]" /> : null}
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onStatusChange(chip.value)}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-[11.5px] font-bold uppercase tracking-wide transition-colors ${
                  active
                    ? "bg-[#1E3FBF] text-white"
                    : "border border-[#E4E1DA] bg-[#F5F6F8] text-[#6B685F] hover:bg-[#EDEBE6]"
                }`}
              >
                {chip.label}
                {count !== undefined ? (
                  <span
                    className={`ml-1.5 rounded px-1 py-px text-[10.5px] tabular-nums ${
                      active ? "bg-white/25 text-white" : "bg-[#E4E1DA] text-[#6B685F]"
                    }`}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            </Fragment>
          );
        })}
      </div>
      {searchable || (meta && !inDeletedView) ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E1DA] px-3 py-2.5">
          {searchable ? (
            <div
              className={cn(
                "flex flex-wrap items-center gap-2",
                searchExtra ? "min-w-0 flex-1" : undefined,
              )}
            >
              <Input
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                // With filters beside it (Bookings), search takes all the room
                // the filters leave: flex-1 grows it from a 0 basis, so it
                // fills the line without claiming all of it the way a bare
                // w-full would, and min-w-80 (320px) wraps it onto its own
                // line before it gets cramped. Alone, it stays 260px.
                className={cn(
                  "h-9",
                  searchExtra ? "w-full min-w-80 flex-1" : "w-65 max-w-full",
                )}
              />
              {searchExtra}
            </div>
          ) : null}
          {meta ? <span className="text-[12.5px] text-[#8A8598]">{meta}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Counts behind each chip, built from the same predicate the list filters with so
 * the badge and the chip can never disagree. Pass the search-filtered rows, not the
 * raw ones — the badges should describe what the current search actually holds.
 */
export function chipCounts<T>(
  items: T[],
  chips: FilterChip[],
  matches: (item: T, chipValue: string) => boolean,
): Record<string, number> {
  return {
    all: items.length,
    ...fromPairs(map(chips, (c) => [c.value, filter(items, (item) => matches(item, c.value)).length])),
  };
}

/** Case-insensitive "does any of these fields contain the query". An empty query
 *  matches everything, so call sites can use it unconditionally. */
export function matchesQuery(query: string, ...fields: (string | null | undefined)[]) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return some(fields, (f) => !!f && f.toLowerCase().includes(q));
}
