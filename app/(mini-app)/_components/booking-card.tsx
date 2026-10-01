"use client";

import { useState } from "react";
import { Calendar, ChevronRight, MapPin } from "lucide-react";
import { StatusPill } from "./status-pill";
import { formatCurrency } from "@/lib/format";
import { hhmmTo12Hour } from "@/lib/time";
import { modifyButtonLabel } from "../_lib/modify-booking";
import type { CustomerBooking } from "../_lib/types";

/** "Today"/"Tomorrow" read better than a bare weekday on the booking rows
 *  (docs/screens/GSC Mini App - Booking Flow.html, screens 01 & 07). */
export function relativeOrShortDate(startsAt: string | null): string {
  if (!startsAt) return "—";
  const date = new Date(startsAt);
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round(
    (startOfDay(date) - startOfDay(new Date())) / 86_400_000,
  );
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Tomorrow";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "7:00 PM · 1 hour" / "6:00 PM · 2 hours" — the reference's spelled-out
 *  duration, distinct from the receipt's abbreviated "1h" (formatDurationMinutes).
 *  A booking that holds no hours reads as "—", the same as the admin table's
 *  slotless row (app/admin/(dashboard)/bookings/bookings-client.tsx). */
export function formatStartAndDuration(hours: string[]): string {
  if (hours.length === 0) return "—";
  const sorted = [...hours].sort();
  const totalHours = sorted.length / 2;
  const label = `${totalHours} hour${totalHours === 1 ? "" : "s"}`;
  return `${hhmmTo12Hour(sorted[0])} · ${label}`;
}

/** The card's date + time subtitle. Cancelled/expired/failed bookings give up their
 *  `BookingSlot` rows so the court is freed (lib/core/bookings.ts's
 *  SLOTLESS_BOOKING_STATUSES), which leaves them with no date or hours to show —
 *  the status pill carries the meaning instead, so the whole line collapses to "—"
 *  rather than reading "—, —". */
export function formatBookingWhen(booking: CustomerBooking): string {
  if (booking.hours.length === 0) return "—";
  return `${relativeOrShortDate(booking.startsAt)}, ${formatStartAndDuration(booking.hours)}`;
}

/**
 * Bordered + a soft shadow — the Round 7 component style. `compact` renders
 * Home's lightweight "next booking" preview instead — icon + name/time/branch only,
 * no status pill, price, or actions (docs/DESIGN.md's Home section).
 */
export function BookingCard({
  booking,
  onCancel,
  onModify,
  onOpen,
  cancelling,
  compact,
}: {
  booking: CustomerBooking;
  /** Opens the booking's ticket; the top of the card becomes tappable (with a
   *  chevron) only with this set. The caller decides which bookings qualify. */
  onOpen?: (booking: CustomerBooking) => void;
  onCancel?: (booking: CustomerBooking) => void;
  /** Opens the Modify screen; the button shows only with this set. */
  onModify?: (booking: CustomerBooking) => void;
  cancelling?: boolean;
  compact?: boolean;
}) {
  // Cancelling frees the court to the next person and moves money, and there
  // is no undo — so the tap that does it is never the first tap. The confirm
  // replaces the action row in place rather than opening an overlay, keeping
  // the Mini App free of backdrop/scroll-lock behaviour it has nowhere else.
  const [confirming, setConfirming] = useState(false);

  if (compact) {
    return (
      <div className="card-shadow flex items-center gap-3 rounded-2xl border border-[#E1DDD3] bg-white p-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF1FC]">
          <Calendar className="h-4.5 w-4.5 text-brand-blue" />
        </div>
        <div>
          <p className="text-[14px] font-bold text-[#16151F]">{booking.no}</p>

          <p className="text-[13.5px] font-bold text-[#16151F]">
            {booking.courtType} {booking.courtCode}
          </p>
          <p className="mt-0.5 text-[12px] text-[#6B685F]">
            {formatBookingWhen(booking)}
          </p>
          <p className="mt-0.5 flex items-center gap-1 text-[12px] text-[#6B685F]">
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {booking.branchName}
          </p>
        </div>
      </div>
    );
  }

  const summary = (
    <>
      <span className="block min-w-0">
        <span className="block text-[14px] font-bold text-[#16151F]">{booking.no}</span>
        <span className="block text-[14px] font-bold text-[#16151F]">
          {booking.courtType} {booking.courtCode}
        </span>

        <span className="mt-0.5 block text-[12.5px] text-[#6B685F]">
          {formatBookingWhen(booking)}
        </span>
        <span className="mt-0.5 flex items-center gap-1 text-[12.5px] text-[#6B685F]">
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {booking.branchName}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <StatusPill status={booking.status} />
        {onOpen ? (
          <ChevronRight className="h-4 w-4 text-[#8A8598]" aria-hidden="true" />
        ) : null}
      </span>
    </>
  );

  return (
    <article className="card-shadow rounded-2xl border border-[#E1DDD3] bg-white p-4">
      {/* Only the summary is the tap target, not the whole card — the action
          row below has its own buttons, and nesting them in one would be
          invalid and swallow their taps. */}
      {onOpen ? (
        <button
          type="button"
          onClick={() => onOpen(booking)}
          aria-label={`View ticket for ${booking.no}`}
          className="flex w-full items-start justify-between gap-3 text-left"
        >
          {summary}
        </button>
      ) : (
        <div className="flex items-start justify-between gap-3">{summary}</div>
      )}

      {onCancel ? (
        booking.status === "pending" ? (
          <p className="mt-3 text-center text-[11.5px] text-[#8A8598]">
            Waiting for payment confirmation
          </p>
        ) : booking.status === "unpaid" ? (
          // Booked by staff, to be paid at the counter (2026-10-01) —
          // nothing for the customer to do here.
          <p className="mt-3 text-center text-[11.5px] text-[#8A8598]">
            Pay at the counter when you arrive
          </p>
        ) : booking.status === "paid" && booking.locked ? (
          <p className="mt-3 text-center text-[11.5px] text-[#8A8598]">
            Starts in less than 2h —{" "}
            {onModify ? "changes and cancel" : "cancel"} locked
          </p>
        ) : booking.status === "paid" ? (
          confirming ? (
            <div className="mt-3 border-t border-[#E1DDD3] pt-3">
              <p className="text-center text-[12.5px] font-bold text-[#16151F]">
                Cancel this booking?
              </p>
              <p className="mt-0.5 text-center text-[11.5px] text-[#6B685F]">
                {formatCurrency(booking.total)} returns to your credit.
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  onClick={() => setConfirming(false)}
                  disabled={cancelling}
                  className="min-h-11 flex-1 rounded-full border border-[#E1DDD3] bg-white text-[12.5px] font-bold text-[#16151F] disabled:opacity-50"
                >
                  Keep
                </button>
                <button
                  onClick={() => onCancel(booking)}
                  disabled={cancelling}
                  className="min-h-11 flex-1 rounded-full bg-danger-text text-[12.5px] font-bold text-white disabled:opacity-50"
                >
                  {cancelling ? "Cancelling…" : "Yes, cancel"}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3">
              <div className="flex gap-2">
                {onModify ? (
                  <button
                    onClick={() => onModify(booking)}
                    disabled={!booking.canModify}
                    className="min-h-11 flex-1 rounded-full border border-brand-blue/40 text-[12.5px] font-bold text-brand-blue disabled:border-[#E1DDD3] disabled:text-[#8A8598]"
                  >
                    {modifyButtonLabel(booking.modificationCount)}
                  </button>
                ) : null}
                <button
                  onClick={() => setConfirming(true)}
                  className="min-h-11 flex-1 rounded-full border border-danger-text/40 text-[12.5px] font-bold text-danger-text"
                >
                  Cancel
                </button>
              </div>
              {onModify && !booking.canModify && booking.modifyReason ? (
                <p className="mt-2 text-center text-[11.5px] text-[#6B685F]">
                  {booking.modifyReason}
                </p>
              ) : null}
            </div>
          )
        ) : null
      ) : null}
    </article>
  );
}
