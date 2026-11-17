"use client";

import { useState } from "react";
import { map } from "lodash-es";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const PAGE_SIZES = [10, 25, 50, 100];

/**
 * Client-side paging for the admin lists. Like {@link useTableSort} it works on
 * rows already in memory (one SWR fetch per list, no server paging), so it slices
 * the *sorted, filtered* rows — page 1 always describes what the current search
 * and chips actually match.
 *
 * The page number is deliberately not reset when the row set shrinks. Instead the
 * stored page is clamped at render, so typing into the search box never lands the
 * reader on a blank page, and clearing the search puts them back where they were.
 */
export function useTablePagination<T>(rows: T[], initialPageSize: number = PAGE_SIZES[1]) {
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [storedPage, setStoredPage] = useState(1);

  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(storedPage, 1), pageCount);
  const start = (page - 1) * pageSize;

  return {
    /** The slice to render — use this in place of the full row array. */
    rows: rows.slice(start, start + pageSize),
    page,
    pageCount,
    pageSize,
    total,
    /** 1-based, inclusive, for the "Showing X–Y of Z" line. */
    from: total === 0 ? 0 : start + 1,
    to: Math.min(start + pageSize, total),
    goTo(next: number) {
      setStoredPage(Math.min(Math.max(next, 1), pageCount));
    },
    /** Resizing keeps the reader near the rows they were looking at. */
    resize(next: number) {
      setStoredPage(Math.floor(start / next) + 1);
      setPageSize(next);
    },
  };
}

/**
 * Paging for a list the server pages (`limit`/`offset`) — the Bookings list,
 * 2026-10-13. Same shape as {@link useTablePagination} minus `rows`, so the
 * same footer renders it: the page holds only what the server sent, and
 * `total` is the server's count of every matching row.
 *
 * `resetKey` is the filters and sort, joined into a string: when it changes the
 * page goes back to 1, since page 4 of a different result set is meaningless.
 * The page is also clamped to the last one, so a deletion that shrinks the
 * list never strands the reader past its end.
 */
export function useServerPagination(
  total: number,
  resetKey: string,
  initialPageSize: number = PAGE_SIZES[1],
) {
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [storedPage, setStoredPage] = useState(1);

  // "Adjust state during render", as in the walk-in drawer.
  const [shownKey, setShownKey] = useState(resetKey);
  if (resetKey !== shownKey) {
    setShownKey(resetKey);
    setStoredPage(1);
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(storedPage, 1), pageCount);
  const start = (page - 1) * pageSize;

  return {
    page,
    pageCount,
    pageSize,
    total,
    from: total === 0 ? 0 : start + 1,
    to: Math.min(start + pageSize, total),
    /** What to send as `limit` / `offset`. */
    limit: pageSize,
    offset: start,
    goTo(next: number) {
      setStoredPage(Math.min(Math.max(next, 1), pageCount));
    },
    resize(next: number) {
      setStoredPage(Math.floor(start / next) + 1);
      setPageSize(next);
    },
  };
}

/** What the footer needs — either hook's result fits. */
export type TablePaginationState = Omit<
  ReturnType<typeof useTablePagination<unknown>>,
  "rows"
>;

/**
 * Footer bar for a paged table. Render it inside the table's card, right after
 * `</Table>`, so the border reads as the card's own divider.
 *
 * It stays put on a single-page list — showing "1 of 1" tells the reader they are
 * seeing everything, where a bar that appears only past some threshold leaves them
 * wondering whether rows are being withheld. It drops out only when there is
 * nothing to page at all, where the table's own empty state says enough.
 */
export function TablePagination({
  pagination,
  /** Plural noun for the "of 132 coupons" line. */
  label = "items",
}: {
  pagination: TablePaginationState;
  label?: string;
}) {
  const { page, pageCount, pageSize, total, from, to, goTo, resize } = pagination;
  if (total === 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E1DA] px-3 py-2.5">
      <div className="flex items-center gap-2 text-[12.5px] text-[#6B685F]">
        <span className="tabular-nums">
          Showing {from}–{to} of {total} {label}
        </span>
        <Select
          value={String(pageSize)}
          onValueChange={(v) => v && resize(Number(v))}
          items={Object.fromEntries(map(PAGE_SIZES, (n) => [String(n), `${n} / page`]))}
        >
          <SelectTrigger size="sm" className="h-7 w-[104px]" aria-label="Rows per page">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {map(PAGE_SIZES, (n) => (
              <SelectItem key={n} value={String(n)}>
                {n} / page
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <nav className="flex items-center gap-1" aria-label="Pagination">
        <Button
          variant="outline"
          size="icon-sm"
          onClick={() => goTo(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        {map(pageNumbers(page, pageCount), (item, i) =>
          item === "gap" ? (
            <span key={`gap-${i}`} className="px-1 text-[12.5px] text-[#8A8598]">
              …
            </span>
          ) : (
            // Square for short numbers, wider for long ones — a fixed square
            // let a four-digit last page spill into its neighbours.
            <Button
              key={item}
              variant={item === page ? "default" : "outline"}
              size="sm"
              onClick={() => goTo(item)}
              aria-current={item === page ? "page" : undefined}
              className="min-w-7 px-1.5 text-sm tabular-nums"
            >
              {item}
            </Button>
          ),
        )}
        <Button
          variant="outline"
          size="icon-sm"
          onClick={() => goTo(page + 1)}
          disabled={page >= pageCount}
          aria-label="Next page"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </nav>
    </div>
  );
}

/**
 * First and last page always show, plus a window around the current one, so the
 * control keeps a stable width instead of growing with the record count.
 */
function pageNumbers(page: number, pageCount: number): (number | "gap")[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);

  const window = [page - 1, page, page + 1].filter((n) => n > 1 && n < pageCount);
  const out: (number | "gap")[] = [1];
  if (window[0] > 2) out.push("gap");
  out.push(...window);
  if (window[window.length - 1] < pageCount - 1) out.push("gap");
  out.push(pageCount);
  return out;
}
