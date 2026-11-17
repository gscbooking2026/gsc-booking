"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { fetcher } from "@/lib/fetcher";
import { useServerPagination } from "./table-pagination";

/**
 * A Settings list the server pages (2026-11-02), wired the way the Bookings
 * list is: `filters` (chip, search, sort) and the page go to
 * `${path}?limit=…&offset=…`, and only the page on screen is loaded.
 *
 * The answer must carry `total` — every row matching the filters — which sizes
 * the pager. A change of filters sends the pager back to page 1.
 */
export function useServerList<Page extends { total: number }>(
  path: string,
  filters: Record<string, string>,
  errorMessage: string,
) {
  // Total comes from the last answer, so the pager is sized before this
  // render's request is built — see useServerPagination.
  const [knownTotal, setKnownTotal] = useState(0);
  const pagination = useServerPagination(knownTotal, JSON.stringify(filters));

  const { data, isLoading, isValidating, mutate } = useSWR<Page>(
    `${path}?${new URLSearchParams({
      ...filters,
      limit: String(pagination.limit),
      offset: String(pagination.offset),
    })}`,
    fetcher,
    {
      // The old page stays up while the next loads — no skeleton flash on
      // every page turn or keystroke.
      keepPreviousData: true,
      onError: () => toast.error(errorMessage),
    },
  );
  if (data && data.total !== knownTotal) setKnownTotal(data.total);

  return {
    data,
    isLoading,
    mutate,
    pagination,
    /** A page turn, search or sort fetching while the old rows stay up. The
     *  very first load has the skeleton rows instead. */
    refetching: isValidating && !isLoading,
  };
}
