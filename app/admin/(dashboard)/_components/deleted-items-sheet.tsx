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
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { fetcher } from "@/lib/fetcher";
import { TableSkeletonRows } from "./table-skeleton";
import { SortableHead, useTableSort, type SortValue } from "./table-sort";
import { TablePagination, useTablePagination } from "./table-pagination";

type DeletedRecord = { id: string; deletedAt: string | null };

/**
 * Generic restore UI for any soft-deleted entity — every settings list follows
 * the same shape (list under `dataKey`, restore via `POST {apiBase}/{id}/restore`),
 * so one sheet covers all of them instead of one bespoke trash view per entity.
 */
export function DeletedItemsSheet<T extends DeletedRecord>({
  open,
  onOpenChange,
  apiBase,
  dataKey,
  title,
  getLabel,
  getDetail,
  onRestored,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  apiBase: string;
  dataKey: string;
  title: string;
  getLabel: (item: T) => string;
  getDetail?: (item: T) => string | null;
  onRestored: () => void;
}) {
  const { data, isLoading, mutate } = useSWR<Record<string, T[]>>(
    open ? `${apiBase}?deleted=true` : null,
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
    mutate();
    onRestored();
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-[480px]">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
        </SheetHeader>
        <div className="max-h-[70vh] overflow-y-auto px-4">
          <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead sort={sort} sortKey="name">Name</SortableHead>
                  <SortableHead sort={sort} sortKey="deletedAt" defaultDir="desc" align="right" className="w-[120px]">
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
                          Restore
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {!isLoading && items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={2} className="py-10 text-center text-[13px] text-[#8A8598]">
                      Nothing deleted.
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
            <TablePagination pagination={pagination} label="items" />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
