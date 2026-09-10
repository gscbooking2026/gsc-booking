"use client";

import { type ReactNode, useMemo } from "react";
import { groupBy, map, orderBy, sortBy } from "lodash-es";
import {
  floorToHour,
  formatDurationMinutes,
  hhmmToMinutes,
  minutesToHHMM,
} from "@/lib/time";
import { cn } from "@/lib/utils";
import { type FeedBooking, isPastHour, localDateString } from "./shared";

/** However busy the board gets, the recency list stays a quick scan rather
 *  than a full ledger — staff who need the rest already have Bookings. */
const NEW_BOOKINGS_LIMIT = 15;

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

function hourToDate(dateStr: string, hhmm: string) {
  return new Date(`${dateStr}T${hhmm}:00`);
}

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
 * returns. "New Bookings" is a recency feed (sorted by `createdAt`);
 * "Upcoming" is a schedule (filtered to what hasn't started yet, grouped by
 * the hour it starts). Two scrollers rather than one long list, so scanning
 * "what just happened" never costs losing your place in "what's next" below
 * it — each keeps its own scroll position.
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

  const upcomingGroups = useMemo(() => {
    const upcoming = sortBy(
      bookings.filter(
        (b) => !isPastHour(date, b.startHour, now, b.durationMinutes),
      ),
      "startHour",
    );
    const isToday = date === localDateString(now);
    // The soonest stretch gets its own "in the next hour" bucket rather than
    // whatever clock hour it happens to fall in — a rolling "now" and fixed
    // hour boundaries otherwise disagree right at the top of the list, which
    // is exactly where staff look first.
    const nextHourCutoff = new Date(now.getTime() + 60 * 60_000);
    const soon = isToday
      ? upcoming.filter((b) => hourToDate(date, b.startHour) < nextHourCutoff)
      : [];
    const rest = isToday
      ? upcoming.filter((b) => hourToDate(date, b.startHour) >= nextHourCutoff)
      : upcoming;

    const byHour = groupBy(rest, (b) => floorToHour(b.startHour));
    const hourGroups = map(Object.keys(byHour).sort(), (hour) => ({
      label: `${hour} — ${minutesToHHMM(hhmmToMinutes(hour) + 60)}`,
      bookings: byHour[hour],
    }));

    return soon.length
      ? [{ label: "In the next hour", bookings: soon }, ...hourGroups]
      : hourGroups;
  }, [bookings, date, now]);

  return (
    <div className="flex h-full min-h-0 flex-col border-l border-border bg-card">
      <div className="flex shrink-0 items-center justify-between border-b border-border px-3.5 py-3">
        <span className="text-[13px] font-bold uppercase tracking-wide">
          Booking Feed
        </span>
        <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-positive-text">
          <span className="h-1.5 w-1.5 rounded-full bg-positive-text" />
          Live
        </span>
      </div>

      <FeedPane
        className="h-[44%]"
        title="New Bookings"
        count={newBookings.length}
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

      <FeedPane className="flex-1" title="Upcoming Bookings">
        {upcomingGroups.length === 0 ? (
          <EmptyRow>Nothing left to come today.</EmptyRow>
        ) : (
          map(upcomingGroups, (group) => (
            <div key={group.label}>
              <div className="border-b border-border bg-muted px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                {group.label}
              </div>
              {map(group.bookings, (b) => (
                <UpcomingRow key={b.id} booking={b} />
              ))}
            </div>
          ))
        )}
      </FeedPane>
    </div>
  );
}

/** One pane's chrome: a title bar that never scrolls (it's a flex sibling of
 *  the list, not inside it) over its own `overflow-y-auto` body — that's what
 *  makes the header "sticky" without needing `position: sticky` at all. */
function FeedPane({
  title,
  count,
  subtitle,
  className,
  children,
}: {
  title: string;
  count?: number;
  subtitle?: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex shrink-0 items-center justify-between border-b border-border px-3.5 py-2.5">
        <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
          {title}
        </span>
        {count !== undefined ? (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-blue px-1.5 text-[10px] font-bold text-white">
            {count}
          </span>
        ) : subtitle ? (
          <span className="text-[10px] font-semibold uppercase text-muted-foreground">
            {subtitle}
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
          <span className="truncate font-semibold">{booking.customerName}</span>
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
        <div className="truncate font-semibold">{booking.customerName}</div>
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
