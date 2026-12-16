"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { XIcon } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { fetcher } from "@/lib/fetcher";
import { formatCurrency, formatSignedCurrency } from "@/lib/format";
import type { CancelRefundBlock } from "@/lib/core/bookings";

type CancelRefundPreview = {
  customerName: string;
  creditBalance: number;
  refundAmount: number;
  creditAfter: number;
  blockedReason: CancelRefundBlock | null;
};

const BLOCKED_NOTE: Record<CancelRefundBlock, string> = {
  walk_in: "Walk-in guest has no credit account — nothing to refund to.",
  nothing_paid: "Nothing has been paid on this booking — nothing to refund.",
};

/**
 * The one admin cancel confirm (2026-10-06), shared by the booking detail
 * dialog, the Bookings list and the walk-in drawer. Two outcomes behind one
 * switch: off is "Cancel, no refund"; on is "Cancel and refund", which shows
 * who gets the credit and their balance before and after. The refund figure
 * comes from the server (`getCancelRefundPreview`) — the same calculation the
 * cancel itself runs — so what staff see is what the ledger gets.
 */
export function CancelBookingDialog({
  booking,
  onOpenChange,
  onCancelled,
  nested = false,
  overlayClassName,
}: {
  /** The booking to cancel; null keeps the dialog closed. */
  booking: { id: string; no: string | null } | null;
  onOpenChange: (open: boolean) => void;
  /** Fires after a successful cancel so the caller can refresh its board. */
  onCancelled: () => void;
  /** Set when raised from inside another dialog or drawer. */
  nested?: boolean;
  overlayClassName?: string;
}) {
  const [refund, setRefund] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const { data, isLoading } = useSWR<{ preview: CancelRefundPreview }>(
    booking ? `/api/admin/bookings/${booking.id}/cancel-preview` : null,
    fetcher,
    // Credit moves between opens (top-ups, other cancels), so never show a
    // cached balance.
    { revalidateOnMount: true, dedupingInterval: 0 },
  );
  const preview = data?.preview;
  const blocked = preview?.blockedReason ?? null;
  const refunding = refund && !!preview && !blocked;

  function handleOpenChange(open: boolean) {
    // Every open starts on "no refund" — refunding is the deliberate choice.
    if (!open) setRefund(false);
    onOpenChange(open);
  }

  async function handleCancel() {
    if (!booking) return;
    setCancelling(true);
    const res = await fetch(`/api/admin/bookings/${booking.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "cancelled", refund: refunding }),
    });
    setCancelling(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(body.error ?? "Failed to cancel booking.");
      return;
    }
    const refunded = Number(body.refund?.amount ?? 0);
    toast.success(
      refunded > 0
        ? `Booking cancelled — ${formatCurrency(refunded)} refunded to credit.`
        : "Booking cancelled — the slot is free again.",
    );
    handleOpenChange(false);
    onCancelled();
  }

  return (
    <AlertDialog open={!!booking} onOpenChange={handleOpenChange}>
      <AlertDialogContent nested={nested} overlayClassName={overlayClassName}>
        {/* The standard ✕ (top right, as on every Dialog) is the way out —
            no "Keep Booking" button beside the destructive one (2026-10-07). */}
        <AlertDialogCancel
          variant="ghost"
          size="icon-sm"
          className="absolute top-2 right-2"
          disabled={cancelling}
        >
          <XIcon />
          <span className="sr-only">Close</span>
        </AlertDialogCancel>
        <AlertDialogHeader className="pr-8">
          <AlertDialogTitle>Cancel booking {booking?.no}?</AlertDialogTitle>
          <AlertDialogDescription>
            This frees the slot for rebooking.
            {refunding
              ? " What was paid goes back to the customer's credit."
              : " No refund is issued."}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-2">
          <label className="flex items-center justify-between gap-3 rounded-lg border border-[#E4E1DA] px-3 py-2.5">
            <span className="text-[13px] font-medium">Refund to credit</span>
            <Switch
              checked={refunding}
              onCheckedChange={setRefund}
              disabled={isLoading || !preview || !!blocked || cancelling}
              aria-label="Refund to credit"
            />
          </label>

          {isLoading ? <Skeleton className="h-3 w-48" /> : null}
          {blocked ? (
            <p className="text-[12px] text-[#8A8598]">{BLOCKED_NOTE[blocked]}</p>
          ) : null}

          {refunding && preview ? (
            <div className="space-y-1 rounded-lg bg-[#F5F6F8] p-3 text-[13px]">
              <Row label="Customer" value={preview.customerName} />
              <Row label="Current credit" value={formatCurrency(preview.creditBalance)} />
              <Row
                label="Refund"
                value={formatSignedCurrency(preview.refundAmount)}
                valueClassName="text-[#2E6B4F]"
              />
              <Row label="Credit after refund" value={formatCurrency(preview.creditAfter)} bold />
            </div>
          ) : null}
        </div>

        <AlertDialogFooter>
          <AlertDialogAction onClick={handleCancel} disabled={cancelling || isLoading}>
            {cancelling
              ? "Cancelling…"
              : refunding
                ? "Cancel & Refund"
                : "Cancel, No Refund"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Row({
  label,
  value,
  bold,
  valueClassName,
}: {
  label: string;
  value: string;
  bold?: boolean;
  valueClassName?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[#6B685F]">{label}</span>
      <span className={`tabular-nums ${bold ? "font-semibold" : ""} ${valueClassName ?? ""}`}>
        {value}
      </span>
    </div>
  );
}
