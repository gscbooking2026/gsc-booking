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
  currentBalance: string;
  totalIn: number;
  totalOut: number;
  entryCount: number;
  lastActivityAt: string | null;
};

export function CustomerCreditReportClient() {
  const { data, isLoading } = useSWR<{ rows: Row[] }>("/api/admin/reports/customer-credit", fetcher, {
    onError: () => toast.error("Failed to load report."),
  });
  const rows = data?.rows ?? [];
  const sort = useTableSort({ key: "currentBalance", dir: "desc" });
  const sortedRows = sort.apply(rows, rowSortValue);
  const pagination = useTablePagination(sortedRows);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-[13px] text-[#6B685F]">
          {isLoading ? <ListCountSkeleton /> : `${rows.length} customer${rows.length === 1 ? "" : "s"}`}
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={rows.length === 0}
          onClick={() =>
            downloadCsv(
              "customer-credit-report.csv",
              map(rows, (r) => ({
                name: r.name,
                // Bare numbers, no "$": the CSV is for spreadsheets, which
                // want to sum these columns.
                current_balance: Number(r.currentBalance).toFixed(2),
                total_in: r.totalIn.toFixed(2),
                total_out: r.totalOut.toFixed(2),
                entries: r.entryCount,
                last_activity_at: r.lastActivityAt ?? "",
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
              <SortableHead sort={sort} sortKey="currentBalance" defaultDir="desc" align="right">Current Balance</SortableHead>
              <SortableHead sort={sort} sortKey="totalIn" defaultDir="desc" align="right">Total In</SortableHead>
              <SortableHead sort={sort} sortKey="totalOut" defaultDir="desc" align="right">Total Out</SortableHead>
              <SortableHead sort={sort} sortKey="entryCount" defaultDir="desc">Entries</SortableHead>
              <SortableHead sort={sort} sortKey="lastActivityAt" defaultDir="desc">Last Activity</SortableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={6} /> : null}
            {map(pagination.rows, (r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{r.name}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatCurrency(r.currentBalance)}</TableCell>
                <TableCell className="text-right text-[#2E6B4F] tabular-nums">+{formatCurrency(r.totalIn)}</TableCell>
                <TableCell className="text-right text-[#C0392B] tabular-nums">-{formatCurrency(r.totalOut)}</TableCell>
                <TableCell className="text-[#6B685F]">{r.entryCount}</TableCell>
                <TableCell className="text-[#6B685F]">
                  {r.lastActivityAt ? new Date(r.lastActivityAt).toLocaleDateString() : "—"}
                </TableCell>
              </TableRow>
            ))}
            {!isLoading && rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-[13px] text-[#8A8598]">
                  No customers yet.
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
    case "totalIn":
      return r.totalIn;
    case "totalOut":
      return r.totalOut;
    case "entryCount":
      return r.entryCount;
    case "lastActivityAt":
      return r.lastActivityAt ? new Date(r.lastActivityAt) : null;
    default:
      return Number(r.currentBalance);
  }
}
