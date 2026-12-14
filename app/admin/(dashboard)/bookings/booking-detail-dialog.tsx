"use client";

import { useState } from "react";
import useSWR from "swr";
import { includes, map, sortBy } from "lodash-es";
import { toast } from "sonner";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetcher } from "@/lib/fetcher";
import {
  dateToHHMM,
  formatDurationMinutes,
  formatHourRanges,
} from "@/lib/time";
import { formatCurrency, formatEnum, formatSignedCurrency } from "@/lib/format";
import { EDITABLE_BOOKING_STATUSES } from "@/lib/core/bookings";
import { BookingStatusBadge } from "../_components/booking-status-badge";
import { CancelBookingDialog } from "../_components/cancel-booking-dialog";
import { versionWhen } from "./version-when";

type BookingDetail = {
  id: string;
  no: string;
  status: string;
  pricingMode: string;
  rateTier: string;
  peopleCount: number;
  billedPeople: number;
  subTotal: string;
  discountTotal: string;
  total: string;
  internalNote: string | null;
  /** From the customer — so far only a Mini App cancel reason. */
  cancelReason: string | null;
  cancelNote: string | null;
  createdAt: string;
  createdByName: string | null;
  updatedByName: string | null;
  customer: { id: string; name: string; telegramId: string | null };
  court: {
    code: string;
    branch: { name: string };
    courtType: { name: string };
  };
  trainer: { name: string } | null;
  coupon: { redeemCode: string; name: string } | null;
  paymentMethod: { name: string } | null;
  paymentReference: string | null;
  bookingSlots: {
    id: string;
    slotDate: string;
    hour: string;
    rate: string;
    amount: string;
  }[];
  payments: {
    id: string;
    paymentMethod: { name: string };
    amount: string;
    allocateAmount: string;
    status: string;
    createdAt: string | null;
  }[];
  versions: {
    id: string;
    status: string;
    courtCode: string;
    date: string | null;
    hours: string[];
    total: string;
    modifiedCount: number;
  }[];
  creditHistoryLogs: {
    id: string;
    action: string;
    amount: string;
    balanceAfter: string;
    createdAt: string | null;
  }[];
  /** Add-on lines as booked (2026-11-18). */
  bookingAddOns?: {
    id: string;
    name: string;
    quantity: number;
    amount: string;
    /** Booking hours charged; null for a per-booking add-on (2026-11-18). */
    hours: string | null;
  }[];
};

export function BookingDetailDialog({
  bookingId,
  onOpenChange,
  onEdit,
  onCancelled,
}: {
  bookingId: string | null;
  onOpenChange: (open: boolean) => void;
  /** Hands the booking back to the list, which owns the edit drawer. */
  onEdit?: (bookingId: string) => void;
  /** Fires after a successful cancel, so whichever board opened this dialog
   *  (Bookings list, Live Courts) can refresh its own data — the slot this
   *  booking held is free again. */
  onCancelled?: () => void;
}) {
  const { data, isLoading, mutate } = useSWR<{ booking: BookingDetail }>(
    bookingId ? `/api/admin/bookings/${bookingId}` : null,
    fetcher,
    { onError: () => toast.error("Failed to load booking.") },
  );
  const booking = data?.booking;
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  // Same shape the booking form itself works from, so viewing a booking and
  // editing it don't read as two different mental models of what it's made of.
  const hours = booking
    ? sortBy(map(booking.bookingSlots, (s) => dateToHHMM(s.hour)))
    : [];
  const firstSlotDate = booking?.bookingSlots[0]?.slotDate.slice(0, 10) ?? "—";

  return (
    <Dialog open={!!bookingId} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[900px]">
        <DialogHeader className="gap-1 pr-8">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="text-[15px]">
              {booking ? booking.no : "Booking"}
            </DialogTitle>
            {booking ? <BookingStatusBadge status={booking.status} /> : null}
          </div>
          <DialogDescription className="text-[12.5px]">
            {booking
              ? `${booking.customer.name} · ${formatCurrency(booking.total)}`
              : "Loading booking…"}
          </DialogDescription>
        </DialogHeader>

        {isLoading || !booking ? (
          <DetailSkeleton />
        ) : (
          <div className="-mx-1 max-h-[65vh] space-y-4 overflow-y-auto px-1">
            <div className="grid gap-x-6 sm:grid-cols-3">
              <Fact
                className="sm:col-span-3"
                label="Customer"
                value={booking.customer.name}
                hint={
                  booking.customer.telegramId
                    ? `@${booking.customer.telegramId}`
                    : undefined
                }
              />

              <Fact label="Branch" value={booking.court.branch.name} />
              <Fact
                label="Court"
                value={booking.court.code}
                hint={booking.court.courtType.name}
              />
              <Fact label="Trainer" value={booking.trainer?.name ?? "None"} />

              <Fact
                className={
                  booking.pricingMode === "per_person" ? "" : "sm:col-span-2"
                }
                label="Pricing Mode"
                value={
                  booking.pricingMode === "per_person"
                    ? "Per Person"
                    : "Full Court"
                }
              />
              <Fact label="Rate Tier" value={formatEnum(booking.rateTier)} />
              {booking.pricingMode === "per_person" ? (
                <Fact
                  label="People"
                  value={`${booking.peopleCount} (billed ${booking.billedPeople})`}
                />
              ) : null}

              <Fact label="Date" value={firstSlotDate} />
              <Fact
                label="Start Time"
                value={hours.length ? formatHourRanges(hours) : "—"}
              />
              <Fact
                label="Duration"
                value={formatDurationMinutes(booking.bookingSlots.length * 30)}
              />

              {/* Full width, like Customer at the top of this grid: it is the
                  only fact on its row either way, and a conditional span would
                  have to track whether the per-person "People" fact is present
                  just to keep the rows even. Null renders as the same em dash
                  Start Time and Date use for "nothing to show" — a Mini App
                  booking settles through ABA or credits (see the Payments and
                  Credit Ledger sections below) and a walk-in predating this
                  field genuinely has no answer, so there is no counter method
                  to name. */}
              <Fact
                className="sm:col-span-3"
                label="Payment Method"
                value={booking.paymentMethod?.name ?? "—"}
              />

              {/* Only when there is one. Unlike the method above, a missing
                  reference is the ordinary case — cash never has one — so an
                  em-dash row here would put a permanent blank on every cash
                  booking's detail for no information. */}
              {booking.paymentReference ? (
                <Fact
                  className="sm:col-span-3"
                  label="Reference ID"
                  value={booking.paymentReference}
                />
              ) : null}
            </div>

            <Section title="Pricing">
              <div className="rounded-lg border border-[#E4E1DA] bg-[#F5F6F8] p-3">
                <div className="space-y-1 text-[13px]">
                  {/* Add-ons (2026-11-18), as booked — already in the
                      Subtotal below. Nothing when the booking has none. */}
                  {map(booking.bookingAddOns ?? [], (a) => (
                    <Row
                      key={a.id}
                      label={
                        a.hours === null
                          ? `${a.name} ×${a.quantity}`
                          : `${a.name} ×${a.quantity} · ${Number(a.hours)}h`
                      }
                      value={formatCurrency(a.amount)}
                    />
                  ))}
                  <Row
                    label="Subtotal"
                    value={formatCurrency(booking.subTotal)}
                  />
                  {Number(booking.discountTotal) > 0 ? (
                    <Row
                      label={
                        booking.coupon
                          ? `Discount (${booking.coupon.redeemCode})`
                          : "Discount"
                      }
                      value={`-${formatCurrency(booking.discountTotal)}`}
                    />
                  ) : null}
                  <Separator className="my-1.5" />
                  <Row
                    label="Total"
                    value={formatCurrency(booking.total)}
                    bold
                  />
                </div>
              </div>
            </Section>

            {booking.versions.length > 1 ? (
              <Section title="Versions">
                <div className="space-y-1.5">
                  {map(booking.versions, (v, i) => (
                    <LineItem
                      key={v.id}
                      left={`v${i + 1} · ${formatEnum(v.status)} · Court ${v.courtCode} · ${versionWhen(v)}`}
                      right={`${formatCurrency(v.total)}${v.id === booking.id ? " · Current" : ""}`}
                    />
                  ))}
                </div>
              </Section>
            ) : null}

            {booking.payments.length > 0 ? (
              <Section title="Payments">
                <div className="space-y-1.5">
                  {map(booking.payments, (p) => (
                    <LineItem
                      key={p.id}
                      left={p.paymentMethod.name}
                      right={`${
                        Number(p.allocateAmount) !== Number(p.amount)
                          ? `${formatCurrency(p.allocateAmount)} of ${formatCurrency(p.amount)}`
                          : formatCurrency(p.amount)
                      } · ${formatEnum(p.status)}`}
                    />
                  ))}
                </div>
              </Section>
            ) : null}

            {booking.creditHistoryLogs.length > 0 ? (
              <Section title="Credit Ledger">
                <div className="space-y-1.5">
                  {map(booking.creditHistoryLogs, (l) => (
                    <LineItem
                      key={l.id}
                      left={l.action}
                      right={formatSignedCurrency(l.amount)}
                      rightClassName={
                        Number(l.amount) < 0
                          ? "text-[#C0392B]"
                          : "text-[#2E6B4F]"
                      }
                    />
                  ))}
                </div>
              </Section>
            ) : null}

            {/* Why the customer cancelled in the Mini App (2026-10-05): the
                option they picked, then their note if they wrote one. */}
            {booking.cancelReason ? (
              <Section title="Cancel Reason">
                <div className="rounded-lg bg-[#F5F6F8] p-3 text-[13px]">
                  <p className="font-medium">{booking.cancelReason}</p>
                  {booking.cancelNote ? (
                    <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
                      {booking.cancelNote}
                    </p>
                  ) : null}
                </div>
              </Section>
            ) : null}

            {booking.internalNote ? (
              <Section title="Internal Note">
                <p className="rounded-lg bg-[#F5F6F8] p-3 text-[13px]">
                  {booking.internalNote}
                </p>
              </Section>
            ) : null}
          </div>
        )}

        {booking ? (
          <DialogFooter className="items-center sm:justify-between">
            <p className="text-[11.5px] text-[#8A8598]">
              Created {new Date(booking.createdAt).toLocaleString()}
              {booking.createdByName ? ` by ${booking.createdByName}` : ""}
              {booking.updatedByName
                ? ` · edited by ${booking.updatedByName}`
                : ""}
            </p>
            <div className="flex items-center gap-2">
              {booking.status === "paid" ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmingCancel(true)}
                >
                  Cancel Booking
                </Button>
              ) : null}
              {onEdit && includes(EDITABLE_BOOKING_STATUSES, booking.status) ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onEdit(booking.id)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit Booking
                </Button>
              ) : null}
            </div>
          </DialogFooter>
        ) : null}

        {/* Nested inside DialogContent, not a sibling of it — a sibling would sit
            behind the open dialog's own focus trap (same rule confirm-close.tsx
            documents for the discard-changes prompt). */}
        <CancelBookingDialog
          booking={confirmingCancel ? booking ?? null : null}
          onOpenChange={setConfirmingCancel}
          onCancelled={() => {
            mutate();
            onCancelled?.();
            onOpenChange(false);
          }}
          nested
        />
      </DialogContent>
    </Dialog>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
        {map([0, 1, 2, 3, 5, 6], (i) => (
          <div
            key={i}
            className={`space-y-1.5 border-b border-[#F0EEE9] py-2 ${i === 0 ? "sm:col-span-3" : ""}`}
          >
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-4 w-32" />
          </div>
        ))}
      </div>
      <Skeleton className="h-3 w-20" />
      <Skeleton className="h-9 w-full rounded-lg" />
      <Skeleton className="h-9 w-full rounded-lg" />
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#8A8598]">
          {title}
        </span>
        <span className="h-px flex-1 bg-[#E4E1DA]" />
      </div>
      {children}
    </section>
  );
}

function Fact({
  label,
  value,
  hint,
  className,
}: {
  label: string;
  value: string;
  hint?: string | null;
  className?: string;
}) {
  return (
    <div className={`border-b border-[#F0EEE9] py-2 ${className ?? ""}`}>
      <div className="text-[11.5px] text-[#8A8598]">{label}</div>
      <div className="mt-0.5 text-[13.5px] text-[#3A382F]">{value}</div>
      {hint ? <div className="text-[11.5px] text-[#8A8598]">{hint}</div> : null}
    </div>
  );
}

function LineItem({
  left,
  right,
  rightClassName,
}: {
  left: string;
  right: string;
  rightClassName?: string;
}) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-[#E4E1DA] px-3 py-2 text-[13px]">
      <span className="font-semibold">{left}</span>
      <span className={rightClassName ?? "text-[#6B685F]"}>{right}</span>
    </div>
  );
}

function Row({
  label,
  value,
  bold,
}: {
  label: string;
  value: string;
  bold?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between ${bold ? "font-semibold" : ""}`}
    >
      <span className="text-[#6B685F]">{label}</span>
      <span>{value}</span>
    </div>
  );
}
