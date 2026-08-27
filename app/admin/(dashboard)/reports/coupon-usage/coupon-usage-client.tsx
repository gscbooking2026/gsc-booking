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
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetcher } from "@/lib/fetcher";
import { TableSkeletonRows, ListCountSkeleton } from "../../_components/table-skeleton";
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
                discount: r.discountType === "percent" ? `${r.discountValue}%` : `$${r.discountValue}`,
                status: r.status,
                branches: r.branches.join("; "),
                redemptions: r.redemptionCount,
                total_discount_given: r.totalDiscountGiven,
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
              <TableHead>Redeem Code</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Discount</TableHead>
              <TableHead>Branches</TableHead>
              <TableHead>Redemptions</TableHead>
              <TableHead>Total Discount Given</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={7} /> : null}
            {map(rows, (r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{r.redeemCode}</TableCell>
                <TableCell>{r.name}</TableCell>
                <TableCell className="text-[#6B685F]">
                  {r.discountType === "percent" ? `${r.discountValue}%` : `$${r.discountValue}`}
                </TableCell>
                <TableCell className="text-[#6B685F]">{r.branches.join(", ")}</TableCell>
                <TableCell className="text-[#6B685F]">
                  {r.redemptionCount}
                  {r.maxUse ? ` / ${r.maxUse}` : ""}
                </TableCell>
                <TableCell className="font-semibold">${r.totalDiscountGiven.toFixed(2)}</TableCell>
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
      </div>
    </div>
  );
}
