"use client";

import { map } from "lodash-es";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCurrency, formatSignedCurrency } from "@/lib/format";
import { versionWhen } from "../bookings/version-when";
import { BookingStatusBadge } from "./booking-status-badge";

/** One version of a booking changed in the Mini App (v2, 2026-11-12), oldest
 *  first, as getBooking returns it. */
export type BookingVersionRow = {
  id: string;
  status: string;
  courtCode: string;
  date: string | null;
  hours: string[];
  total: string;
  createdAt: string | null;
};

const CHANGED_AT = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Phnom_Penh",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/**
 * The booking's versions as a table, opened from the History button by the
 * Edit Booking title (the old Modify's place, 2026-11-16). Read-only. The
 * first row is the original booking (shaded, so it doesn't read as a change);
 * each later row is one change, with the difference from the row before.
 */
export function ChangeHistoryDialog({
  bookingNo,
  versions,
  open,
  onOpenChange,
}: {
  bookingNo: string;
  versions: BookingVersionRow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const changes = versions.length - 1;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent nested className="sm:max-w-[min(860px,calc(100%-2rem))]">
        <DialogHeader className="gap-1 pr-8">
          <DialogTitle className="text-[15px]">
            Modify booking history · {bookingNo} · {changes}{" "}
            {changes === 1 ? "change" : "changes"}
          </DialogTitle>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-auto rounded-xl border border-[#E4E1DA] bg-white">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Changed</TableHead>
                <TableHead>Court</TableHead>
                <TableHead>Session</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Difference</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {map(versions, (v, i) => {
                const diff =
                  i === 0
                    ? null
                    : Number(v.total) - Number(versions[i - 1].total);
                return (
                  <TableRow
                    key={v.id}
                    className={
                      i === 0
                        ? "bg-[#F5F6F8] tabular-nums hover:bg-[#F5F6F8]"
                        : "tabular-nums"
                    }
                  >
                    <TableCell className="text-[#6B685F]">
                      {v.createdAt
                        ? CHANGED_AT.format(new Date(v.createdAt))
                        : "—"}
                    </TableCell>
                    <TableCell className="font-medium">{v.courtCode}</TableCell>
                    {/* "Mon 16 Nov 18:00 – 19:00": spaced dash here. */}
                    <TableCell>{versionWhen(v).replace("–", " – ")}</TableCell>
                    <TableCell className="text-right">
                      {formatCurrency(v.total)}
                    </TableCell>
                    <TableCell className="text-right text-[#6B685F]">
                      {/* Zero reads as "—": the price didn't move. */}
                      {diff == null || diff === 0
                        ? "—"
                        : formatSignedCurrency(diff)}
                    </TableCell>
                    <TableCell>
                      <BookingStatusBadge status={v.status} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
