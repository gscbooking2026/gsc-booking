"use client";

import { StatusPill } from "./status-pill";
import { hhmmTo12Hour } from "@/lib/time";
import type { CustomerBooking } from "../_lib/types";

/** Bordered, not shadowed — the Padel Pro component style Round 6 locked in. */
export function BookingCard({
  booking,
  onCancel,
  cancelling,
}: {
  booking: CustomerBooking;
  onCancel?: (booking: CustomerBooking) => void;
  cancelling?: boolean;
}) {
  const date = booking.startsAt
    ? new Date(booking.startsAt).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      })
    : "—";

  return (
    <article className="rounded-2xl border border-[#E4E1DA] bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[14px] font-bold text-[#16151F]">
            {booking.courtType} · {booking.courtCode}
          </p>
          <p className="mt-0.5 text-[12.5px] text-[#6B685F]">
            {date} · {booking.hours.map(hhmmTo12Hour).join(", ")}
          </p>
          <p className="mt-0.5 text-[12.5px] text-[#6B685F]">{booking.branchName}</p>
        </div>
        <StatusPill status={booking.status} />
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-[#E4E1DA] pt-3">
        <span className="text-[11.5px] text-[#6B685F]">{booking.no}</span>
        <span className="text-[14px] font-bold text-[#16151F]">${booking.total.toFixed(2)}</span>
      </div>

      {onCancel && booking.status === "confirmed" ? (
        <button
          onClick={() => onCancel(booking)}
          disabled={cancelling}
          className="mt-3 min-h-11 w-full rounded-full border border-[#E4E1DA] text-[12.5px] font-bold text-danger-text disabled:opacity-50"
        >
          {cancelling ? "Cancelling…" : "Cancel booking"}
        </button>
      ) : null}
    </article>
  );
}
