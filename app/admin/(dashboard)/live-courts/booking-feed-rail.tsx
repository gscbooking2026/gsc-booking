"use client";

import { type ReactNode, useMemo } from "react";
import { map, orderBy, sortBy } from "lodash-es";
import {
  formatDurationMinutes,
  hhmmToMinutes,
  minutesToHHMM,
} from "@/lib/time";
import { cn } from "@/lib/utils";
import { type FeedBooking, isPastHour } from "./shared";

/** However busy the board gets, both panes stay a quick scan rather than a
 *  full ledger — staff who need the rest already have Bookings. */
const NEW_BOOKINGS_LIMIT = 15;
const UPCOMING_LIMIT = 15;

/** No payment-status or check-in tracking exists anywhere in the system yet
 *  (no field records whether a booking was actually paid, no check-in
 *  concept at all) — so both status pills below read the booking's own
 *  lifecycle status rather than inventing state nothing actually tracks.
 *  "cancelled" never appears: the feed drops those upstream. */
const STATUS_STYLES: Record<string, { label: string; className: string }> = {
  confirmed: {
    label: "Confirmed",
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
 * The Live Courts board's right rail — two independently scrolling panes,
 * both derived from the one flat `feed.bookings` list the snapshot already
 * returns, and both capped to a quick scan rather than a full ledger (staff
 * who need the rest already have Bookings). "New Bookings" is a recency feed
 * (sorted by `createdAt`); "Upcoming" is a schedule (filtered to what hasn't
 * started yet, sorted by start time) — a flat list rather than grouped by
 * hour, so a busy stretch doesn't push later bookings out past the cap.
 */
export function BookingFeedRail({
  bookings,
  date,
  now,
}: {
  bookings: FeedBooking[];
  date: string;
  now: Date;
}) {
  const newBookings = useMemo(
    () =>
      orderBy(bookings, (b) => b.createdAt ?? "", "desc").slice(
        0,
        NEW_BOOKINGS_LIMIT,
      ),
    [bookings],
  );

  const upcomingBookings = useMemo(
    () =>
      sortBy(
        bookings.filter(
          (b) => !isPastHour(date, b.startHour, now, b.durationMinutes),
        ),
        "startHour",
      ).slice(0, UPCOMING_LIMIT),
    [bookings, date, now],
  );

  return (
    <div className="flex h-full min-h-0 flex-col border-l border-border bg-card">
      {/* <div className="flex shrink-0 items-center justify-between border-b border-border px-3.5 py-3">
        <span className="text-[13px] font-bold uppercase tracking-wide">
          Booking Feed
        </span>
        <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-positive-text">
          <span className="h-1.5 w-1.5 rounded-full bg-positive-text" />
          Live
        </span>
      </div> */}

      <FeedPane
        className="h-1/2"
        title="New Bookings"
        count={newBookings.length}
        accent="blue"
      >
        {newBookings.length === 0 ? (
          <EmptyRow>No bookings yet today.</EmptyRow>
        ) : (
          map(newBookings, (b) => (
            <NewBookingRow key={b.id} booking={b} now={now} />
          ))
        )}
      </FeedPane>

      <div className="h-px shrink-0 bg-border" />

      <FeedPane
        className="flex-1"
        title="Upcoming Bookings"
        count={upcomingBookings.length}
      >
        {upcomingBookings.length === 0 ? (
          <EmptyRow>Nothing left to come today.</EmptyRow>
        ) : (
          map(upcomingBookings, (b) => <UpcomingRow key={b.id} booking={b} />)
        )}
      </FeedPane>
    </div>
  );
}

/** Header bar colors per pane — "New Bookings" reads as the more urgent of
 *  the two (recency, walk-in-at-the-counter energy) so it gets the primary
 *  brand-blue; "Upcoming" stays on the violet it already had. */
const ACCENT_STYLES = {
  blue: { bg: "bg-brand-blue", text: "text-brand-blue" },
  violet: { bg: "bg-brand-violet", text: "text-brand-violet" },
} as const;

/** One pane's chrome: a title bar that never scrolls (it's a flex sibling of
 *  the list, not inside it) over its own `overflow-y-auto` body — that's what
 *  makes the header "sticky" without needing `position: sticky` at all. */
function FeedPane({
  title,
  count,
  className,
  accent = "violet",
  children,
}: {
  title: string;
  count?: number;
  className: string;
  accent?: keyof typeof ACCENT_STYLES;
  children: ReactNode;
}) {
  const { bg, text } = ACCENT_STYLES[accent];
  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div
        className={cn(
          "flex shrink-0 items-center justify-between px-3.5 py-2.5",
          bg,
        )}
      >
        <span className="text-[11px] font-bold uppercase tracking-wide text-white">
          {title}
        </span>
        {count !== undefined ? (
          <span
            className={cn(
              "flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1.5 text-[11px] font-bold",
              text,
            )}
          >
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

function NewBookingRow({ booking, now }: { booking: FeedBooking; now: Date }) {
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
            <span className="font-semibold">{booking.no}</span>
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
              {booking.source === "mini_app" ? "Mini App" : "Walk-in"}
            </span>
          </div>
          <span className="shrink-0 text-[12px] font-bold">
            ${Number(booking.total).toFixed(0)}
          </span>
        </div>
      </div>
    </div>
  );
}

function UpcomingRow({ booking }: { booking: FeedBooking }) {
  return (
    <div className="flex items-start gap-3 border-b border-border/60 px-3.5 py-2.5 text-[12px] last:border-0">
      <span className="w-11 shrink-0 pt-px text-[12px] font-bold">
        {booking.startHour}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-col items-start gap-0.5 truncate text-[13px]">
          <span className="font-semibold">{booking.no}</span>
          <span className="font-semibold">{booking.customerName}</span>
        </div>
        <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
          {booking.courtCode} · {formatDurationMinutes(booking.durationMinutes)}
        </div>
      </div>
      <StatusPill status={booking.status} />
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
