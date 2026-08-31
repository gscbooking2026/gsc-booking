"use client";

import useSWR from "swr";
import { includes, map } from "lodash-es";
import { toast } from "sonner";
import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { dateToHHMM } from "@/lib/time";
import { formatEnum } from "@/lib/format";
import { EDITABLE_BOOKING_STATUSES } from "@/lib/core/bookings";

type BookingDetail = {
  id: string;
  no: string;
  status: string;
  pricingMode: string;
  peopleCount: number;
  billedPeople: number;
  subTotal: string;
  discountTotal: string;
  total: string;
  internalNote: string | null;
  createdAt: string;
  createdByName: string | null;
  updatedByName: string | null;
  customer: { id: string; name: string; telegramId: string | null };
  court: { code: string; branch: { name: string }; courtType: { name: string } };
  trainer: { name: string } | null;
  coupon: { redeemCode: string; name: string } | null;
  bookingSlots: { id: string; slotDate: string; hour: string; rate: string; amount: string }[];
  payments: { id: string; paymentMethod: { name: string }; amount: string; status: string; createdAt: string | null }[];
  creditHistoryLogs: { id: string; action: string; amount: string; balanceAfter: string; createdAt: string | null }[];
};

const STATUS_STYLES: Record<string, string> = {
  confirmed: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  completed: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  pending: "bg-[#FCEFD8] text-[#B5731B] hover:bg-[#FCEFD8]",
  cancelled: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
  expired: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
  failed: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
};

export function BookingDetailDialog({
  bookingId,
  onOpenChange,
  onEdit,
}: {
  bookingId: string | null;
  onOpenChange: (open: boolean) => void;
  /** Hands the booking back to the list, which owns the edit drawer. */
  onEdit?: (bookingId: string) => void;
}) {
  const { data, isLoading } = useSWR<{ booking: BookingDetail }>(
    bookingId ? `/api/admin/bookings/${bookingId}` : null,
    fetcher,
    { onError: () => toast.error("Failed to load booking.") },
  );
  const booking = data?.booking;

  return (
    <Dialog open={!!bookingId} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader className="gap-1 pr-8">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="text-[15px]">{booking ? booking.no : "Booking"}</DialogTitle>
            {booking ? <Badge className={STATUS_STYLES[booking.status] ?? ""}>{formatEnum(booking.status)}</Badge> : null}
          </div>
          <DialogDescription className="text-[12.5px]">
            {booking ? `${booking.customer.name} · $${booking.total}` : "Loading booking…"}
          </DialogDescription>
        </DialogHeader>

        {isLoading || !booking ? (
          <DetailSkeleton />
        ) : (
          <div className="-mx-1 max-h-[65vh] space-y-4 overflow-y-auto px-1">
            <div className="grid gap-x-6 sm:grid-cols-2">
              <Fact label="Customer" value={booking.customer.name} hint={booking.customer.telegramId} />
              <Fact
                label="Court"
                value={`${booking.court.branch.name} — ${booking.court.code}`}
                hint={booking.court.courtType.name}
              />
              <Fact label="Trainer" value={booking.trainer?.name ?? "None"} />
              <Fact
                label="People"
                value={`${booking.peopleCount} (billed ${booking.billedPeople})`}
                hint={booking.pricingMode === "full_court" ? "Full court" : "Per person"}
              />
            </div>

            <Section title="Schedule">
              <div className="space-y-1.5">
                {map(booking.bookingSlots, (s) => (
                  <LineItem key={s.id} left={`${s.slotDate.slice(0, 10)} · ${dateToHHMM(s.hour)}`} right={`$${s.amount}`} />
                ))}
              </div>
            </Section>

            <Section title="Pricing">
              <div className="space-y-1 text-[13px]">
                <Row label="Subtotal" value={`$${booking.subTotal}`} />
                {Number(booking.discountTotal) > 0 ? (
                  <Row
                    label={booking.coupon ? `Discount (${booking.coupon.redeemCode})` : "Discount"}
                    value={`-$${booking.discountTotal}`}
                  />
                ) : null}
                <Separator className="my-1.5" />
                <Row label="Total" value={`$${booking.total}`} bold />
              </div>
            </Section>

            {booking.payments.length > 0 ? (
              <Section title="Payments">
                <div className="space-y-1.5">
                  {map(booking.payments, (p) => (
                    <LineItem key={p.id} left={p.paymentMethod.name} right={`$${p.amount} · ${formatEnum(p.status)}`} />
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
                      right={`${Number(l.amount) >= 0 ? "+" : ""}${l.amount}`}
                      rightClassName={Number(l.amount) < 0 ? "text-[#C0392B]" : "text-[#2E6B4F]"}
                    />
                  ))}
                </div>
              </Section>
            ) : null}

            {booking.internalNote ? (
              <Section title="Internal Note">
                <p className="rounded-lg bg-[#F5F6F8] p-3 text-[13px]">{booking.internalNote}</p>
              </Section>
            ) : null}
          </div>
        )}

        {booking ? (
          <DialogFooter className="items-center sm:justify-between">
            <p className="text-[11.5px] text-[#8A8598]">
              Created {new Date(booking.createdAt).toLocaleString()}
              {booking.createdByName ? ` by ${booking.createdByName}` : ""}
              {booking.updatedByName ? ` · edited by ${booking.updatedByName}` : ""}
            </p>
            {onEdit && includes(EDITABLE_BOOKING_STATUSES, booking.status) ? (
              <Button variant="outline" size="sm" onClick={() => onEdit(booking.id)}>
                <Pencil className="h-3.5 w-3.5" />
                Edit Booking
              </Button>
            ) : null}
          </DialogFooter>
        ) : null}

      </DialogContent>
    </Dialog>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {map([0, 1, 2, 3], (i) => (
          <div key={i} className="space-y-1.5 border-b border-[#F0EEE9] py-2">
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

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#8A8598]">{title}</span>
        <span className="h-px flex-1 bg-[#E4E1DA]" />
      </div>
      {children}
    </section>
  );
}

function Fact({ label, value, hint }: { label: string; value: string; hint?: string | null }) {
  return (
    <div className="border-b border-[#F0EEE9] py-2">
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

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex items-center justify-between ${bold ? "font-semibold" : ""}`}>
      <span className="text-[#6B685F]">{label}</span>
      <span>{value}</span>
    </div>
  );
}
