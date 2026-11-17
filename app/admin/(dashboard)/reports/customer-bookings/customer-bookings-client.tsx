"use client";

import useSWR from "swr";
import { map } from "lodash-es";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetcher } from "@/lib/fetcher";
import { formatCurrency } from "@/lib/format";
import { TableSkeletonRows, ListCountSkeleton } from "../../_components/table-skeleton";
import { SortableHead, useTableSort, type SortValue } from "../../_components/table-sort";
import { TablePagination, useTablePagination } from "../../_components/table-pagination";
import { downloadCsv } from "@/lib/csv";

type Row = {
  id: string;
  name: string;
  totalBookings: number;
  confirmed: number;
  completed: number;
  cancelled: number;
  totalSpent: number;
};

export function CustomerBookingsReportClient() {
  const { data, isLoading } = useSWR<{ rows: Row[] }>("/api/admin/reports/customer-bookings", fetcher, {
    onError: () => toast.error("Failed to load report."),
  });
  const rows = data?.rows ?? [];
  const sort = useTableSort({ key: "totalBookings", dir: "desc" });
  const sortedRows = sort.apply(rows, rowSortValue);
  const pagination = useTablePagination(sortedRows);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-[13px] text-[#6B685F]">
          {isLoading ? <ListCountSkeleton /> : `${rows.length} customer${rows.length === 1 ? "" : "s"} with bookings`}
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={rows.length === 0}
          onClick={() =>
            downloadCsv(
              "customer-bookings-report.csv",
              map(rows, (r) => ({
                name: r.name,
                total_bookings: r.totalBookings,
                confirmed: r.confirmed,
                completed: r.completed,
                cancelled: r.cancelled,
                // Bare number, no "$": the CSV is for spreadsheets, which want
                // to sum this column.
                total_spent: r.totalSpent.toFixed(2),
              })),
            )
          }
        >
          <Download className="h-4 w-4" />
          Export CSV
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <SortableHead sort={sort} sortKey="name">Customer</SortableHead>
              <SortableHead sort={sort} sortKey="totalBookings" defaultDir="desc">Total Bookings</SortableHead>
              <SortableHead sort={sort} sortKey="confirmed" defaultDir="desc">Paid</SortableHead>
              <SortableHead sort={sort} sortKey="completed" defaultDir="desc">Completed</SortableHead>
              <SortableHead sort={sort} sortKey="cancelled" defaultDir="desc">Cancelled</SortableHead>
              <SortableHead sort={sort} sortKey="totalSpent" defaultDir="desc" align="right">Total Spent</SortableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={6} /> : null}
            {map(pagination.rows, (r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{r.name}</TableCell>
                <TableCell className="text-[#6B685F]">{r.totalBookings}</TableCell>
                <TableCell className="text-[#6B685F]">{r.confirmed}</TableCell>
                <TableCell className="text-[#6B685F]">{r.completed}</TableCell>
                <TableCell className="text-[#6B685F]">{r.cancelled}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatCurrency(r.totalSpent)}</TableCell>
              </TableRow>
            ))}
            {!isLoading && rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-[13px] text-[#8A8598]">
                  No bookings yet.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        <TablePagination pagination={pagination} label="customers" />
      </div>
    </div>
  );
}

function rowSortValue(r: Row, key: string): SortValue {
  switch (key) {
    case "name":
      return r.name;
    case "confirmed":
      return r.confirmed;
    case "completed":
      return r.completed;
    case "cancelled":
      return r.cancelled;
    case "totalSpent":
      return r.totalSpent;
    default:
      return r.totalBookings;
  }
}
