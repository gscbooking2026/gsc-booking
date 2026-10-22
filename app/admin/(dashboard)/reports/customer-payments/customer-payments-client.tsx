"use client";

import { useState } from "react";
import { map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { fetcher } from "@/lib/fetcher";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency, formatEnum } from "@/lib/format";
import { TableSkeletonRows } from "../../_components/table-skeleton";
import { SortableHead, useTableSort, type SortValue } from "../../_components/table-sort";
import { TablePagination, useTablePagination } from "../../_components/table-pagination";

type PaymentRow = {
  id: string;
  customerName: string;
  bookingNo: string | null;
  method: string;
  amount: string;
  status: string;
  createdAt: string | null;
};

type MethodStat = { method: string; count: number; total: number };

const STATUS_STYLES: Record<string, string> = {
  confirmed: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  pending: "bg-[#FCEFD8] text-[#B5731B] hover:bg-[#FCEFD8]",
  failed: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
  expired: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
};

// Venue time, not the browser's — the counter and staff abroad read the same.
const PAID_AT = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Phnom_Penh",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function CustomerPaymentsReportClient() {
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const query = new URLSearchParams({
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
  });

  const { data, isLoading } = useSWR<{ payments: PaymentRow[]; byMethod: MethodStat[] }>(
    `/api/admin/reports/customer-payments?${query.toString()}`,
    fetcher,
    { onError: () => toast.error("Failed to load report.") },
  );
  const payments = data?.payments ?? [];
  const byMethod = data?.byMethod ?? [];
  const sort = useTableSort({ key: "createdAt", dir: "desc" });
  const sortedPayments = sort.apply(payments, paymentSortValue);
  const pagination = useTablePagination(sortedPayments);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <DatePicker value={dateFrom} onChange={setDateFrom} />
          <span className="text-[13px] text-[#8A8598]">to</span>
          <DatePicker value={dateTo} onChange={setDateTo} />
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={payments.length === 0}
          onClick={() =>
            downloadCsv(
              "customer-payments-report.csv",
              map(payments, (p) => ({
                customer: p.customerName,
                booking_no: p.bookingNo ?? "",
                method: p.method,
                // Bare number, no "$": the CSV is for spreadsheets, which want
                // to sum this column.
                amount: Number(p.amount).toFixed(2),
                status: p.status,
                date: p.createdAt ?? "",
              })),
            )
          }
        >
          <Download className="h-4 w-4" />
          Export CSV
        </Button>
      </div>

      {isLoading ? (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {map([0, 1, 2, 3], (i) => (
            <div key={i} className="rounded-xl border border-[#E4E1DA] bg-white p-3">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="mt-2 h-5 w-20" />
              <Skeleton className="mt-1.5 h-3 w-24" />
            </div>
          ))}
        </div>
      ) : byMethod.length > 0 ? (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {map(byMethod, (m) => (
            <div key={m.method} className="rounded-xl border border-[#E4E1DA] bg-white p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#8A8598]">{m.method}</div>
              <div className="mt-1 text-[18px] font-bold">{formatCurrency(m.total)}</div>
              <div className="text-[11px] text-[#8A8598]">{m.count} transaction{m.count === 1 ? "" : "s"}</div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <SortableHead sort={sort} sortKey="customer">Customer</SortableHead>
              <SortableHead sort={sort} sortKey="booking">Booking</SortableHead>
              <SortableHead sort={sort} sortKey="method">Method</SortableHead>
              <SortableHead sort={sort} sortKey="amount" defaultDir="desc" align="right">Amount</SortableHead>
              <SortableHead sort={sort} sortKey="status">Status</SortableHead>
              <SortableHead sort={sort} sortKey="createdAt" defaultDir="desc">Date & Time</SortableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={6} /> : null}
            {map(pagination.rows, (p) => (
              <TableRow key={p.id}>
                <TableCell className="font-medium">{p.customerName}</TableCell>
                <TableCell className="text-[#6B685F]">{p.bookingNo ?? "—"}</TableCell>
                <TableCell className="text-[#6B685F]">{p.method}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatCurrency(p.amount)}</TableCell>
                <TableCell>
                  <Badge className={STATUS_STYLES[p.status] ?? ""}>{formatEnum(p.status)}</Badge>
                </TableCell>
                <TableCell className="text-[#6B685F] tabular-nums">
                  {p.createdAt ? PAID_AT.format(new Date(p.createdAt)) : "—"}
                </TableCell>
              </TableRow>
            ))}
            {!isLoading && payments.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-[13px] text-[#8A8598]">
                  No payments in this range.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        <TablePagination pagination={pagination} label="payments" />
      </div>
    </div>
  );
}

function paymentSortValue(p: PaymentRow, key: string): SortValue {
  switch (key) {
    case "customer":
      return p.customerName;
    case "booking":
      return p.bookingNo;
    case "method":
      return p.method;
    case "amount":
      return Number(p.amount);
    case "status":
      return p.status;
    default:
      return p.createdAt ? new Date(p.createdAt) : null;
  }
}
