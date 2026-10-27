"use client";

import useSWR from "swr";
import { map } from "lodash-es";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  redeemCode: string;
  name: string;
  discountType: string;
  discountValue: string;
  status: string;
  maxUse: number | null;
  usePerUser: number | null;
  branches: string[];
  redemptionCount: number;
  totalDiscountGiven: number;
};

export function CouponUsageReportClient() {
  const { data, isLoading } = useSWR<{ rows: Row[] }>("/api/admin/reports/coupon-usage", fetcher, {
    onError: () => toast.error("Failed to load report."),
  });
  const rows = data?.rows ?? [];
  const sort = useTableSort({ key: "redemptions", dir: "desc" });
  const sortedRows = sort.apply(rows, rowSortValue);
  const pagination = useTablePagination(sortedRows);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-[13px] text-[#6B685F]">
          {isLoading ? <ListCountSkeleton /> : `${rows.length} coupon${rows.length === 1 ? "" : "s"}`}
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={rows.length === 0}
          onClick={() =>
            downloadCsv(
              "coupon-usage-report.csv",
              map(rows, (r) => ({
                redeem_code: r.redeemCode,
                name: r.name,
                discount: r.discountType === "percent" ? `${r.discountValue}%` : formatCurrency(r.discountValue),
                status: r.status,
                branches: r.branches.join("; "),
                redemptions: r.redemptionCount,
                // No "$" here, unlike the column above: this one stays a bare
                // number so a spreadsheet can still sum the column.
                total_discount_given: r.totalDiscountGiven.toFixed(2),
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
              <SortableHead sort={sort} sortKey="redeemCode">Redeem Code</SortableHead>
              <SortableHead sort={sort} sortKey="name">Name</SortableHead>
              <SortableHead sort={sort} sortKey="discount" defaultDir="desc" align="right">Discount</SortableHead>
              <SortableHead sort={sort} sortKey="branches">Branches</SortableHead>
              <SortableHead sort={sort} sortKey="redemptions" defaultDir="desc">Redemptions</SortableHead>
              <SortableHead sort={sort} sortKey="totalDiscount" defaultDir="desc" align="right">Total Discount Given</SortableHead>
              <SortableHead sort={sort} sortKey="status">Status</SortableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={7} /> : null}
            {map(pagination.rows, (r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{r.redeemCode}</TableCell>
                <TableCell>{r.name}</TableCell>
                <TableCell className="text-right text-[#6B685F] tabular-nums">
                  {r.discountType === "percent" ? `${r.discountValue}%` : formatCurrency(r.discountValue)}
                </TableCell>
                <TableCell className="text-[#6B685F]">{r.branches.join(", ")}</TableCell>
                <TableCell className="text-[#6B685F]">
                  {r.redemptionCount}
                  {r.maxUse ? ` / ${r.maxUse}` : ""}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatCurrency(r.totalDiscountGiven)}</TableCell>
                <TableCell>
                  {r.status === "live" ? (
                    <Badge className="bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]">Live</Badge>
                  ) : (
                    <Badge variant="secondary">Paused</Badge>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {!isLoading && rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-[13px] text-[#8A8598]">
                  No coupons yet.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        <TablePagination pagination={pagination} label="coupons" />
      </div>
    </div>
  );
}

function rowSortValue(r: Row, key: string): SortValue {
  switch (key) {
    case "redeemCode":
      return r.redeemCode;
    case "name":
      return r.name;
    case "discount":
      // Percent and fixed aren't comparable as raw numbers, so the two kinds are
      // kept apart: every percent coupon sorts above every fixed one.
      return (r.discountType === "percent" ? 1_000_000 : 0) + Number(r.discountValue);
    case "branches":
      return r.branches.join(", ");
    case "totalDiscount":
      return r.totalDiscountGiven;
    case "status":
      return r.status;
    default:
      return r.redemptionCount;
  }
}
