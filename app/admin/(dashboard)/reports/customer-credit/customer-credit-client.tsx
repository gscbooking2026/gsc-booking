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
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetcher } from "@/lib/fetcher";
import { TableSkeletonRows, ListCountSkeleton } from "../../_components/table-skeleton";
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
                current_balance: r.currentBalance,
                total_in: r.totalIn,
                total_out: r.totalOut,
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
              <TableHead>Customer</TableHead>
              <TableHead>Current Balance</TableHead>
              <TableHead>Total In</TableHead>
              <TableHead>Total Out</TableHead>
              <TableHead>Entries</TableHead>
              <TableHead>Last Activity</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={6} /> : null}
            {map(rows, (r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{r.name}</TableCell>
                <TableCell className="font-semibold">${r.currentBalance}</TableCell>
                <TableCell className="text-[#2E6B4F]">+${r.totalIn.toFixed(2)}</TableCell>
                <TableCell className="text-[#C0392B]">-${r.totalOut.toFixed(2)}</TableCell>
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
      </div>
    </div>
  );
}
