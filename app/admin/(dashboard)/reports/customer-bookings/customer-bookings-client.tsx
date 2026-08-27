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
                total_spent: r.totalSpent,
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
              <TableHead>Total Bookings</TableHead>
              <TableHead>Confirmed</TableHead>
              <TableHead>Completed</TableHead>
              <TableHead>Cancelled</TableHead>
              <TableHead>Total Spent</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={6} /> : null}
            {map(rows, (r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{r.name}</TableCell>
                <TableCell className="text-[#6B685F]">{r.totalBookings}</TableCell>
                <TableCell className="text-[#6B685F]">{r.confirmed}</TableCell>
                <TableCell className="text-[#6B685F]">{r.completed}</TableCell>
                <TableCell className="text-[#6B685F]">{r.cancelled}</TableCell>
                <TableCell className="font-semibold">${r.totalSpent.toFixed(2)}</TableCell>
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
      </div>
    </div>
  );
}
