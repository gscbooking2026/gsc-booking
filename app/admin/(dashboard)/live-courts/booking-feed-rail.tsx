"use client";

import { type ReactNode, useMemo } from "react";
import { map, orderBy } from "lodash-es";
import { hhmmToMinutes, minutesToHHMM } from "@/lib/time";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type FeedBooking } from "./shared";

const SOURCE_LABELS: Record<FeedBooking["source"], string> = {
  mini_app: "Mini App",
  walk_in: "Walk-in",
  phone_call: "Phone call",
};

/** However busy the board gets, the pane stays a quick scan rather than a
 *  full ledger — staff who need the rest already have Bookings. */
const NEW_BOOKINGS_LIMIT = 15;

/** No payment-status or check-in tracking exists anywhere in the system yet
 *  (no field records whether a booking was actually paid, no check-in
 *  concept at all) — so both status pills below read the booking's own
 *  lifecycle status rather than inventing state nothing actually tracks.
 *  "cancelled" never appears: the feed drops those upstream. */
const STATUS_STYLES: Record<string, { label: string; className: string }> = {
  paid: {
    label: "Paid",
    className: "border-positive-text/30 bg-positive-bg text-positive-text",
  },
  completed: {
    label: "Completed",
    className: "border-border bg-muted text-muted-foreground",
  },
  pending: {
    label: "Pending",
    className: "border-pending-text/30 bg-pending-bg text-pending-text",
  },
  unpaid: {
    label: "Unpaid",
    className: "border-pending-text/30 bg-pending-bg text-pending-text",
  },
  expired: {
    label: "Expired",
    className: "border-danger-text/30 bg-danger-bg text-danger-text",
  },
  failed: {
    label: "Failed",
    className: "border-danger-text/30 bg-danger-bg text-danger-text",
  },
};

/** Two-letter monogram, same fallback the nav avatars use. */
function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/** "3 MIN AGO" / "2 HR AGO" / "5 DAYS AGO" — coarse on purpose, this is a
 *  glance at how fresh the list is, not a precise clock. */
function relativeTime(createdAt: string | null, now: Date) {
  if (!createdAt) return "";
  const minutes = Math.max(
    0,
    Math.round((now.getTime() - new Date(createdAt).getTime()) / 60_000),
  );
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/**
 * The Live Courts board's right rail — a recency feed (sorted by
 * `createdAt`) of every booking made today, capped to a quick scan rather
 * than a full ledger (staff who need the rest already have Bookings).
 */
export function BookingFeedRail({
  bookings,
  now,
  onOpenBooking,
}: {
  bookings: FeedBooking[];
  now: Date;
  /** Opens the booking in the edit drawer — the same place the grid's booked
   *  cells go, so the rail is a way into the record rather than a dead-end
   *  summary of it. */
  onOpenBooking: (bookingId: string) => void;
}) {
  const newBookings = useMemo(
    () =>
      orderBy(bookings, (b) => b.createdAt ?? "", "desc").slice(
        0,
        NEW_BOOKINGS_LIMIT,
      ),
    [bookings],
  );

  return (
    <div className="flex h-full min-h-0 flex-col border-l border-border bg-card">
      <FeedPane
        className="flex-1"
        title="New Bookings"
        count={newBookings.length}
      >
        {newBookings.length === 0 ? (
          <EmptyRow>No bookings yet today.</EmptyRow>
        ) : (
          map(newBookings, (b) => (
            <NewBookingRow
              key={b.id}
              booking={b}
              now={now}
              onOpenBooking={onOpenBooking}
            />
          ))
        )}
      </FeedPane>
    </div>
  );
}

/** One pane's chrome: a title bar that never scrolls (it's a flex sibling of
 *  the list, not inside it) over its own `overflow-y-auto` body — that's what
 *  makes the header "sticky" without needing `position: sticky` at all. The
 *  brand gradient (same one the sidebar's active item and the login button
 *  use) gives it the same weight as the app's other primary chrome. */
function FeedPane({
  title,
  count,
  className,
  children,
}: {
  title: string;
  count?: number;
  className: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="brand-gradient-bg flex shrink-0 items-center justify-between px-3.5 py-2.5">
        <span className="text-[11px] font-bold uppercase tracking-wide text-white">
          {title}
        </span>
        {count !== undefined ? (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1.5 text-[11px] font-bold text-brand-blue">
            {count}
          </span>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const style = STATUS_STYLES[status] ?? {
    label: status,
    className: "border-border bg-muted text-muted-foreground",
  };
  return (
    <span
      className={cn(
        "shrink-0 rounded-full border px-1.5 py-px text-[9px] font-bold uppercase tracking-wide",
        style.className,
      )}
    >
      {style.label}
    </span>
  );
}

function NewBookingRow({
  booking,
  now,
  onOpenBooking,
}: {
  booking: FeedBooking;
  now: Date;
  onOpenBooking: (bookingId: string) => void;
}) {
  const endHour = minutesToHHMM(
    hhmmToMinutes(booking.startHour) + booking.durationMinutes,
  );
  return (
    <div className="flex gap-2.5 border-b border-border/60 px-3.5 py-2.5 text-[12px] last:border-0">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#EDE8FB] text-[10px] font-bold text-brand-blue">
        {initials(booking.customerName)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex flex-col items-start gap-0.5 truncate text-[13px]">
            <button
              type="button"
              onClick={() => onOpenBooking(booking.id)}
              title={`Edit ${booking.no ?? "booking"}`}
              aria-label={`Edit ${booking.no ?? "booking"}`}
              className="cursor-pointer font-semibold text-brand-blue underline hover:underline"
            >
              {booking.no ?? "—"}
            </button>
            <span className="font-semibold">{booking.customerName}</span>
          </div>
          <span className="shrink-0 text-[13px] text-muted-foreground">
            {relativeTime(booking.createdAt, now)}
          </span>
        </div>
        <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
          {booking.courtCode} · {booking.startHour}–{endHour}
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <StatusPill status={booking.status} />
            <span className="truncate text-[10px] text-muted-foreground">
              {SOURCE_LABELS[booking.source]}
            </span>
          </div>
          <span className="shrink-0 text-[12px] font-bold">
            {formatCurrency(booking.total)}
          </span>
        </div>
      </div>
    </div>
  );
}

function EmptyRow({ children }: { children: ReactNode }) {
  return (
    <div className="px-3.5 py-6 text-center text-[12px] text-muted-foreground">
      {children}
    </div>
  );
}
