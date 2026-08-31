"use client";

import { useState } from "react";
import { map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetcher } from "@/lib/fetcher";
import { TableSkeletonRows } from "./table-skeleton";
import { SortableHead, useTableSort, type SortValue } from "./table-sort";
import { TablePagination, useTablePagination } from "./table-pagination";

type DeletedRecord = { id: string; deletedAt: string | null };

/**
 * Generic restore UI for any soft-deleted entity — every list follows the same
 * shape (records under `dataKey`, restore via `POST {apiBase}/{id}/restore`), so
 * one panel covers all of them instead of a bespoke trash view per entity.
 *
 * Rendered in place of the list's own table when its Deleted chip is picked, so
 * the deleted records read as another slice of the same list rather than a
 * separate screen. It only mounts on that chip, which is what keeps the extra
 * `?deleted=true` fetch off every page load.
 */
export function DeletedItemsPanel<T extends DeletedRecord>({
  apiBase,
  dataKey,
  getLabel,
  getDetail,
  onRestored,
  emptyLabel = "Nothing deleted.",
}: {
  apiBase: string;
  dataKey: string;
  getLabel: (item: T) => string;
  getDetail?: (item: T) => string | null;
  onRestored: () => void;
  emptyLabel?: string;
}) {
  const { data, isLoading, mutate } = useSWR<Record<string, T[]>>(
    `${apiBase}?deleted=true`,
    fetcher,
    { onError: () => toast.error("Failed to load deleted items.") },
  );
  const items = data?.[dataKey] ?? [];
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const sort = useTableSort({ key: "deletedAt", dir: "desc" });
  const sortedItems = sort.apply(items, (item, key): SortValue =>
    key === "name" ? getLabel(item) : item.deletedAt ? new Date(item.deletedAt) : null,
  );
  const pagination = useTablePagination(sortedItems);

  async function handleRestore(id: string) {
    setRestoringId(id);
    const res = await fetch(`${apiBase}/${id}/restore`, { method: "POST" });
    setRestoringId(null);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to restore.");
      return;
    }
    toast.success("Restored.");
    // Both lists move: the record leaves this one and rejoins the caller's.
    mutate();
    onRestored();
  }

  return (
    <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
      <Table>
        <TableHeader>
          <TableRow>
            <SortableHead sort={sort} sortKey="name">Name</SortableHead>
            <SortableHead sort={sort} sortKey="deletedAt" defaultDir="desc" align="right" className="w-[160px]">
              Deleted
            </SortableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading ? <TableSkeletonRows columns={2} /> : null}
          {map(pagination.rows, (item) => {
            const detail = getDetail?.(item);
            return (
              <TableRow key={item.id}>
                <TableCell>
                  <div className="font-medium">{getLabel(item)}</div>
                  <div className="text-[11.5px] text-[#8A8598]">
                    {detail ? `${detail} · ` : ""}
                    {item.deletedAt ? `Deleted ${new Date(item.deletedAt).toLocaleDateString()}` : null}
                  </div>
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleRestore(item.id)}
                    disabled={restoringId === item.id}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {restoringId === item.id ? "Restoring…" : "Restore"}
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
          {!isLoading && items.length === 0 ? (
            <TableRow>
              <TableCell colSpan={2} className="py-10 text-center text-[13px] text-[#8A8598]">
                {emptyLabel}
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      <TablePagination pagination={pagination} label="deleted items" />
    </div>
  );
}
