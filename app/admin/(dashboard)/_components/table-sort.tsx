"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import { map } from "lodash-es";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { TableHead } from "@/components/ui/table";

export type SortDir = "asc" | "desc";
export type SortState = { key: string; dir: SortDir };
/** What a column sorts on. `null`/`undefined` always sink to the bottom, in both
 *  directions — an empty cell is missing data, not the smallest value. */
export type SortValue = string | number | boolean | Date | null | undefined;

/**
 * Click-to-sort for the admin lists. Every list already holds its full row set in
 * memory (one SWR fetch, no server paging), so sorting stays client-side: no
 * refetch, and it composes with the search and status filters instead of fighting
 * them. Sort the *filtered* rows — the order should describe what's on screen.
 */
export function useTableSort(initial: SortState, labels?: Record<string, string>) {
  const [sort, setSort] = useState<SortState>(initial);

  return {
    sort,
    /** Filter-bar note, so the "Sorted by …" line can't drift from the header. */
    summary: labels
      ? `Sorted by ${labels[sort.key] ?? sort.key}, ${sort.dir === "asc" ? "ascending" : "descending"}`
      : null,
    /** Same column flips direction; a new column starts at its natural one. */
    toggle(key: string, defaultDir: SortDir = "asc") {
      setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: defaultDir }));
    },
    /** `getValue` maps a row + column key to the value that column sorts on. */
    apply<T>(rows: T[], getValue: (row: T, key: string) => SortValue): T[] {
      return sortRows(rows, sort, getValue);
    },
  };
}

export type TableSort = ReturnType<typeof useTableSort>;

function sortRows<T>(rows: T[], sort: SortState, getValue: (row: T, key: string) => SortValue): T[] {
  // Decorate with the index so equal values keep their incoming order — without
  // it a re-sort on a column full of ties shuffles rows under the reader.
  const decorated = map(rows, (row, index) => ({ row, index, value: normalize(getValue(row, sort.key)) }));
  const flip = sort.dir === "desc" ? -1 : 1;

  return map(
    [...decorated].sort((a, b) => {
      if (a.value === null || b.value === null) {
        if (a.value === b.value) return a.index - b.index;
        return a.value === null ? 1 : -1;
      }
      const diff =
        typeof a.value === "string" && typeof b.value === "string"
          ? a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: "base" })
          : Number(a.value) - Number(b.value);
      return diff === 0 ? a.index - b.index : diff * flip;
    }),
    (d) => d.row,
  );
}

function normalize(value: SortValue): string | number | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

/**
 * A `TableHead` whose label is a sort button. Drop-in for the plain one — pass the
 * hook and the key this column sorts by; columns without a `sortKey` stay plain.
 */
export function SortableHead({
  sort,
  sortKey,
  defaultDir = "asc",
  className,
  align = "left",
  children,
}: {
  sort: TableSort;
  sortKey: string;
  /** Direction the first click picks. Numbers and dates usually read best as "desc". */
  defaultDir?: SortDir;
  className?: string;
  align?: "left" | "right";
  children: ReactNode;
}) {
  const active = sort.sort.key === sortKey;
  const Icon = !active ? ChevronsUpDown : sort.sort.dir === "asc" ? ArrowUp : ArrowDown;

  return (
    <TableHead className={className} aria-sort={active ? (sort.sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        onClick={() => sort.toggle(sortKey, defaultDir)}
        className={`-mx-1 flex w-[calc(100%+0.5rem)] cursor-pointer items-center gap-1 rounded px-1 py-0.5 transition-colors hover:text-[#1E3FBF] ${
          align === "right" ? "justify-end" : ""
        } ${active ? "text-[#1E3FBF]" : ""}`}
      >
        {children}
        <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? "opacity-100" : "opacity-40"}`} />
      </button>
    </TableHead>
  );
}
