"use client";

import { map } from "lodash-es";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { formatHourRanges } from "@/lib/time";
import { BookingStatusBadge } from "./booking-status-badge";

/** One `booking_modifications` row, as getBooking returns it. It records only
 *  the session moved to — the one moved from isn't kept, so the history lists
 *  destinations. */
export type BookingModificationRow = {
  id: string;
  courtLabel: string | null;
  slotDate: string;
  hours: { slots: { hour: string }[] };
  oldTotal: string;
  newTotal: string;
  difference: string;
  /** What paid the extra: one of these is the whole difference (the
   *  customer's Credit/KHQR pick), both 0 when it cost the same or less. */
  creditApplied: string;
  bankDue: string;
  status: string;
  createdAt: string;
  appliedAt: string | null;
};

const CHANGED_AT = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Phnom_Penh",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
// `slotDate` is a bare date (midnight UTC) — read it in UTC so it can't shift.
const SLOT_DATE = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  month: "short",
  day: "numeric",
});

/** One Change history row, one string per column. */
export function modificationSummary(m: BookingModificationRow) {
  return {
    id: m.id,
    changedAt: CHANGED_AT.format(new Date(m.createdAt)),
    court: m.courtLabel ?? "Unknown court",
    date: SLOT_DATE.format(new Date(m.slotDate)),
    time: formatHourRanges(map(m.hours.slots, (s) => s.hour)),
    oldTotal: formatCurrency(m.oldTotal),
    newTotal: formatCurrency(m.newTotal),
    // Zero reads as "—": the price didn't move.
    difference:
      Number(m.difference) === 0 ? "—" : formatSignedCurrency(m.difference),
    paymentMethod: paymentMethodLabel(m),
  };
}

/** "Credit" or "KHQR" — what the customer paid the extra with. "—" when
 *  nothing was paid: same price, or cheaper (that went back to credit, which
 *  the `refunded` status already says). */
function paymentMethodLabel(m: BookingModificationRow) {
  const methods = [
    ...(Number(m.creditApplied) > 0 ? ["Credit"] : []),
    ...(Number(m.bankDue) > 0 ? ["KHQR"] : []),
  ];
  return methods.length ? methods.join(" + ") : "—";
}

/**
 * The booking's Mini App changes as a table, opened from the Edit Booking
 * header. Read-only. Only the changes that went through — paid, refunded or
 * modified (user, 2026-10-20); the caller filters, so the History button
 * counts the same rows. Staff edits from the drawer aren't recorded, so they never appear
 * here.
 */
export function ChangeHistoryDialog({
  bookingNo,
  modifications,
  open,
  onOpenChange,
}: {
  bookingNo: string;
  modifications: BookingModificationRow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent nested className="sm:max-w-[min(860px,calc(100%-2rem))]">
        <DialogHeader className="gap-1 pr-8">
          <DialogTitle className="text-[15px]">
            Modify booking history · {bookingNo}
          </DialogTitle>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-auto rounded-xl border border-[#E4E1DA] bg-white">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>ID</TableHead>
                <TableHead>Changed</TableHead>
                <TableHead>Court</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Time</TableHead>
                <TableHead className="text-right">Old Total</TableHead>
                <TableHead className="text-right">New Total</TableHead>
                <TableHead className="text-right">Difference</TableHead>
                <TableHead>Payment Method</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {map(modifications, (m) => {
                const row = modificationSummary(m);
                return (
                  <TableRow key={m.id} className="tabular-nums">
                    <TableCell className="text-[#6B685F]">{row.id}</TableCell>
                    <TableCell className="text-[#6B685F]">
                      {row.changedAt}
                    </TableCell>
                    <TableCell className="font-medium">{row.court}</TableCell>
                    <TableCell>{row.date}</TableCell>
                    <TableCell>{row.time}</TableCell>
                    <TableCell className="text-right text-[#6B685F]">
                      {row.oldTotal}
                    </TableCell>
                    <TableCell className="text-right font-semibold">
                      {row.newTotal}
                    </TableCell>
                    {/* The sign says which way; no colour — "+" here is the
                        customer paying more, not credit coming back. */}
                    <TableCell className="text-right">
                      {row.difference}
                    </TableCell>
                    <TableCell>{row.paymentMethod}</TableCell>
                    {/* Always shown (user, 2026-10-20) — the bookings' own
                        badge, so `paid` reads the same green as there. */}
                    <TableCell>
                      <BookingStatusBadge status={m.status} />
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
