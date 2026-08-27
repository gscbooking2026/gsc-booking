"use client";

import type { ReactNode } from "react";
import { filter, fromPairs, map, some } from "lodash-es";
import { Input } from "@/components/ui/input";

export type FilterChip = { value: string; label: string };

/** Every chip row starts with this, so callers only list their real statuses. */
export const ALL_CHIP: FilterChip = { value: "all", label: "All" };

/**
 * Status chips + search shared by every manage list whose model carries a status
 * enum. Filtering itself stays in the page — each list searches different fields
 * and some chips (Today, Ended) are derived rather than a plain status match —
 * so this component only owns the control's look and its two values.
 */
export function ManageFilterBar({
  chips,
  status,
  onStatusChange,
  counts,
  search,
  onSearchChange,
  searchPlaceholder,
  meta,
}: {
  chips: FilterChip[];
  status: string;
  onStatusChange: (value: string) => void;
  /** How many records sit behind each chip, keyed by chip value plus "all".
   *  Build it with `chipCounts` so a badge can't disagree with its chip. */
  counts?: Record<string, number>;
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  /** Right-hand note — the sort order, or a filtered-count line. */
  meta?: ReactNode;
}) {
  return (
    <div className="mb-4 overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
      <div className="flex flex-wrap gap-2 px-3 py-2.5">
        {map([ALL_CHIP, ...chips], (chip) => {
          const active = status === chip.value;
          return (
            <button
              key={chip.value}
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
              {counts ? (
                <span
                  className={`ml-1.5 rounded px-1 py-px text-[10.5px] tabular-nums ${
                    active ? "bg-white/25 text-white" : "bg-[#E4E1DA] text-[#6B685F]"
                  }`}
                >
                  {counts[chip.value] ?? 0}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E1DA] px-3 py-2.5">
        <Input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          className="h-9 w-full max-w-[260px]"
        />
        {meta ? <span className="text-[12.5px] text-[#8A8598]">{meta}</span> : null}
      </div>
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
