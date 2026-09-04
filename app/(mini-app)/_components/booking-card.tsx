"use client";

import { Calendar } from "lucide-react";
import { StatusPill } from "./status-pill";
import { hhmmTo12Hour } from "@/lib/time";
import type { CustomerBooking } from "../_lib/types";

/** Modify has no backend behind it yet (no modification-count field exists) —
 *  the count is a fixed display value, and tapping it just says so, matching
 *  the mockup's look without inventing a fake edit flow (docs/DESIGN.md). */
const MODIFY_COUNT_PLACEHOLDER = 2;

/** "Today"/"Tomorrow" read better than a bare weekday on the booking rows
 *  (docs/screens/GSC Mini App - Booking Flow.html, screens 01 & 07). */
function relativeOrShortDate(startsAt: string | null): string {
  if (!startsAt) return "—";
  const date = new Date(startsAt);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(date) - startOfDay(new Date())) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Tomorrow";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "7:00 PM · 1 hour" / "6:00 PM · 2 hours" — the reference's spelled-out
 *  duration, distinct from the receipt's abbreviated "1h" (formatDurationMinutes). */
function formatStartAndDuration(hours: string[]): string {
  const sorted = [...hours].sort();
  const totalHours = sorted.length / 2;
  const label = `${totalHours} hour${totalHours === 1 ? "" : "s"}`;
  return `${hhmmTo12Hour(sorted[0])} · ${label}`;
}

/**
 * Bordered + a soft shadow — the Round 7 component style. `compact` renders
 * Home's lightweight "next booking" preview instead — icon + name/time only,
 * no status pill, price, or actions (docs/DESIGN.md's Home section).
 */
export function BookingCard({
  booking,
  onCancel,
  onModify,
  cancelling,
  compact,
}: {
  booking: CustomerBooking;
  onCancel?: (booking: CustomerBooking) => void;
  onModify?: (booking: CustomerBooking) => void;
  cancelling?: boolean;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <div className="card-shadow flex items-center gap-3 rounded-2xl border border-[#E1DDD3] bg-white p-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF1FC]">
          <Calendar className="h-4.5 w-4.5 text-brand-blue" />
        </div>
        <div>
          <p className="text-[13.5px] font-bold text-[#16151F]">
            {booking.courtType} {booking.courtCode}
          </p>
          <p className="mt-0.5 text-[12px] text-[#6B685F]">
            {relativeOrShortDate(booking.startsAt)}, {formatStartAndDuration(booking.hours)}
          </p>
        </div>
      </div>
    );
  }

  return (
    <article className="card-shadow rounded-2xl border border-[#E1DDD3] bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[14px] font-bold text-[#16151F]">
            {booking.courtType} {booking.courtCode}
          </p>
          <p className="mt-0.5 text-[12.5px] text-[#6B685F]">
            {relativeOrShortDate(booking.startsAt)}, {formatStartAndDuration(booking.hours)}
          </p>
        </div>
        <StatusPill status={booking.status} />
      </div>

      {onCancel ? (
        booking.status === "pending" ? (
          <p className="mt-3 text-center text-[11.5px] text-[#8A8598]">
            Waiting for payment confirmation
          </p>
        ) : booking.status === "confirmed" && booking.locked ? (
          <p className="mt-3 text-center text-[11.5px] text-[#8A8598]">
            Starts in less than 2h — modify/cancel locked
          </p>
        ) : booking.status === "confirmed" ? (
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => onModify?.(booking)}
              className="min-h-11 flex-1 rounded-full border border-[#E1DDD3] text-[12.5px] font-bold text-[#16151F]"
            >
              Modify ({MODIFY_COUNT_PLACEHOLDER} left)
            </button>
            <button
              onClick={() => onCancel(booking)}
              disabled={cancelling}
              className="min-h-11 flex-1 rounded-full border border-danger-text/40 text-[12.5px] font-bold text-danger-text disabled:opacity-50"
            >
              {cancelling ? "Cancelling…" : "Cancel"}
            </button>
          </div>
        ) : null
      ) : null}
    </article>
  );
}
