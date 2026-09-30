"use client";

import { useEffect, useState } from "react";
import { sortBy } from "lodash-es";
import { formatCurrency } from "@/lib/format";
import { halfHoursFromStart } from "@/lib/time";

export type Branch = { id: string; name: string };

/** One board cell. Most hours still render as a single 60-minute cell exactly as
 *  before; a cell is only 30 minutes when its two halves genuinely differ (one
 *  booked and the other open, say) — see `getLiveCourtsSnapshot`. `hour` is the
 *  cell's own start mark ("18:00" or "18:30"), not necessarily the base hour. */
export type SlotHour = {
  hour: string;
  durationMinutes: 30 | 60;
  fullCourtRate: string | null;
  perPersonRate: string | null;
  /** `status` is the booking's lifecycle status — "pending" means an unpaid
   *  hold (e.g. a Mini App checkout still waiting on ABA) rather than a sale. */
  booking: {
    id: string;
    no: string;
    customerName: string;
    status: string;
  } | null;
  block: { id: string; reason: string | null } | null;
};

/** The underlying half-hour reservation marks a cell represents — one for a
 *  30-minute cell, two for a merged 60-minute one. This is what actually gets
 *  selected/booked/blocked when staff click a cell. */
export function cellHalfHours(cell: SlotHour): string[] {
  return halfHoursFromStart(cell.hour, cell.durationMinutes);
}

/**
 * Collapses adjacent same-status half-hour cells back into one 60-minute cell —
 * purely the Live Courts board's own display preference. `getLiveCourtsSnapshot`
 * always returns the raw half-hour breakdown (every start mark, so a booking
 * picker can offer a half-hour start even inside a wide-open hour); the board is
 * the one place that wants fewer, denser cells whenever nothing forces a split.
 */
export function mergeAdjacentCells(hours: SlotHour[]): SlotHour[] {
  const sorted = sortBy(hours, "hour");
  const merged: SlotHour[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const cell = sorted[i];
    const next = sorted[i + 1];
    const canMerge =
      cell.durationMinutes === 30 &&
      cell.hour.endsWith(":00") &&
      next?.durationMinutes === 30 &&
      next.hour === `${cell.hour.slice(0, 2)}:30` &&
      (cell.booking?.id ?? null) === (next.booking?.id ?? null) &&
      (cell.block?.id ?? null) === (next.block?.id ?? null);
    if (canMerge) {
      merged.push({
        ...cell,
        durationMinutes: 60,
        fullCourtRate:
          cell.fullCourtRate == null
            ? null
            : (Number(cell.fullCourtRate) * 2).toString(),
        perPersonRate:
          cell.perPersonRate == null
            ? null
            : (Number(cell.perPersonRate) * 2).toString(),
      });
      i++; // the paired half is consumed along with it
    } else {
      merged.push(cell);
    }
  }
  return merged;
}

export type CourtSnapshot = {
  id: string;
  code: string;
  status: string;
  branch: { id: string; name: string };
  courtType: { id: string; name: string };
  /** Null only for a court whose game link was deactivated — every court is meant
   *  to carry exactly one game (see lib/core/courts.ts). */
  game: { id: string; name: string } | null;
  hours: SlotHour[];
};

export type FilterOption = { id: string; name: string };

/** One booking, reshaped for the Booking Feed rail — one entry per
 *  reservation rather than per half-hour slot, built client-side (see
 *  `LiveCourtsClient`) from `GET /api/admin/bookings`, not from the snapshot.
 *  `startHour` is the earliest half-hour the booking covers on the board's
 *  date. `source` is derived from `createdBy` (null only for the
 *  customer-facing Mini App flow — every staff path sets it) rather than
 *  stored directly, since nothing tracks booking channel as its own field.
 *  `status` is the booking's own lifecycle status (BOOKING_STATUSES, minus
 *  "cancelled" — the feed never includes those). */
export type FeedBooking = {
  id: string;
  no: string;
  customerName: string;
  courtCode: string;
  branchName: string;
  startHour: string;
  durationMinutes: number;
  createdAt: string | null;
  status: string;
  source: "mini_app" | "walk_in";
  total: string;
};

export type Snapshot = {
  courts: CourtSnapshot[];
  /** Taken from every active court, not just the ones on screen, so a filter can
   *  always be widened again. */
  filterOptions: { courtTypes: FilterOption[]; games: FilterOption[] };
  summary: {
    totalSlotsToday: number;
    bookedSlotsToday: number;
    blockedSlotsToday: number;
    availableSlotsToday: number;
    utilizationRate: number;
    revenueToday: number;
  };
};

export type BranchGroup = { id: string; name: string; courts: CourtSnapshot[] };

/**
 * Splits the snapshot into branch groups. A court is labelled by its code alone,
 * so without a branch heading two courts from different venues read as
 * neighbours. The snapshot already arrives ordered by branch name then code — a
 * Map keeps that order, where groupBy's numeric-ish keys would re-sort it.
 */
export function groupByBranch(courts: CourtSnapshot[]): BranchGroup[] {
  const groups = new Map<string, BranchGroup>();
  for (const court of courts) {
    const group = groups.get(court.branch.id);
    if (group) group.courts.push(court);
    else
      groups.set(court.branch.id, {
        id: court.branch.id,
        name: court.branch.name,
        courts: [court],
      });
  }
  return [...groups.values()];
}

/** "13:00" → { display: "1", meridiem: "PM", full: "1:00 PM" }; "13:30" → { display:
 *  "1:30", meridiem: "PM", full: "1:30 PM" }. A bare 24h number reads ambiguously in
 *  a dense header, so the grid shows the 12h number over its meridiem. */
export function formatHour(hour: string) {
  const h = Number(hour.slice(0, 2));
  const m = hour.slice(3, 5);
  const display = h % 12 === 0 ? 12 : h % 12;
  const meridiem = h < 12 ? "AM" : "PM";
  return {
    display: m === "00" ? String(display) : `${display}:${m}`,
    meridiem,
    full: `${display}:${m} ${meridiem}`,
  };
}

export type SlotState = "played" | "past" | "booked" | "blocked" | "open";

/** The browser's calendar date as "YYYY-MM-DD" — the same shape the board's date
 *  state uses, so the two compare as plain strings. Deliberately the machine's own
 *  clock: the counter's PC is the venue's clock as far as the board is concerned. */
export function localDateString(now: Date = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * Whether a cell starting at `hour` on `dateStr` has already fully elapsed. The
 * block staff are currently in still counts as bookable — a walk-in at 18:20 can
 * still book the 18:00-19:00 hour, and one at 18:40 can still book a 18:30-19:00
 * half — so a cell is only past once the clock has moved past its *end*.
 */
export function isPastHour(
  dateStr: string,
  hour: string,
  now: Date,
  durationMinutes: number = 60,
) {
  const today = localDateString(now);
  if (dateStr !== today) return dateStr < today;
  const [h, m] = hour.split(":").map(Number);
  const endMinutes = h * 60 + m + durationMinutes;
  return endMinutes <= now.getHours() * 60 + now.getMinutes();
}

/**
 * Whether the clock is currently inside the cell starting at `hour` on `dateStr` —
 * started but not yet elapsed. The complement of `isPastHour` only on today's
 * board: on any other date nothing is in play, past or future alike.
 */
export function isCurrentHour(
  dateStr: string,
  hour: string,
  now: Date,
  durationMinutes: number = 60,
) {
  if (dateStr !== localDateString(now)) return false;
  const [h, m] = hour.split(":").map(Number);
  const startMinutes = h * 60 + m;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return (
    startMinutes <= nowMinutes && nowMinutes < startMinutes + durationMinutes
  );
}

/**
 * Re-renders on the hour boundary's minute so a slot greys itself out as the clock
 * passes it, without waiting for the next 8s snapshot poll to happen to land.
 */
export function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/**
 * An hour that has already gone by can't be booked whatever else is true of it, so
 * `past` outranks the rest — except that a booked one reads as `played` (2026-09-29),
 * so staff can still tell a used hour from an empty one after the clock passes it; a court that's wholly out of service makes every one of
 * its remaining hours read as maintenance, same as an individually blocked one.
 */
export function slotState(
  slot: SlotHour,
  opts: { past?: boolean; offline?: boolean } = {},
): SlotState {
  if (opts.past) return slot.booking ? "played" : "past";
  if (slot.booking) return "booked";
  if (slot.block || opts.offline) return "blocked";
  return "open";
}

/** The rate a slot is sold at, preferring the full-court price and falling back to
 *  the per-person one for courts that only price that way. */
export function slotRate(slot: SlotHour) {
  const raw = slot.fullCourtRate ?? slot.perPersonRate;
  if (raw == null) return null;
  if (!Number.isFinite(Number(raw))) return null;
  return formatCurrency(raw);
}

export function slotTitle(
  slot: SlotHour,
  opts: { past?: boolean; offline?: boolean } = {},
) {
  const base = formatHour(slot.hour).full;
  const rate = slotRate(slot);
  const time = rate ? `${base} · ${rate}` : base;
  // Even a past or offline hour still says who booked it — the tooltip is the only
  // place that detail survives once the cell greys out.
  const detail = slot.booking
    ? `${slot.booking.status === "pending" ? "Pending payment" : "Booked"} — ${slot.booking.customerName} (${slot.booking.no})`
    : slot.block
      ? `Blocked for maintenance${slot.block.reason ? ` — ${slot.block.reason}` : ""}`
      : opts.offline
        ? "Court under maintenance"
        : "Open";
  if (opts.past) return `${time} · Hour has passed — ${detail}`;
  return `${time} · ${detail}`;
}

/** Green = free to sell, red = taken, yellow = maintenance, grey = the hour is gone,
 *  grey with diagonal stripes = the hour is gone and was booked (the stripes set
 *  it apart from an empty past hour without leaning on colour).
 *  Every state is a tinted chip of the same weight so no one colour shouts over the
 *  others across a wall of slots. */
const SLOT_COLORS: Record<SlotState, string> = {
  open: "border border-positive-text/30 bg-positive-bg text-positive-text",
  booked: "border border-danger-text/30 bg-danger-bg text-danger-text",
  blocked: "border border-pending-text/30 bg-pending-bg text-pending-text",
  past: "border border-border bg-muted text-muted-foreground",
  played:
    "border border-border bg-[repeating-linear-gradient(135deg,var(--color-muted)_0_5px,color-mix(in_oklab,var(--color-foreground)_8%,var(--color-muted))_5px_10px)] text-foreground/70",
};

/**
 * One clickable hour, shared by both views so the colour scheme can't drift between
 * them. `dense` is the grid variant: it labels the cell with who booked it and hides
 * the hour (the column header already carries it); the card variant always shows the
 * hour, since its chips aren't aligned under one.
 */
export function SlotButton({
  slot,
  onClick,
  dense,
  past,
  offline,
  selected,
}: {
  slot: SlotHour;
  onClick: () => void;
  dense?: boolean;
  /** Picked out as part of a multi-slot selection. Drawn as a ring rather than a
   *  fifth colour, so the slot still says whether it's open or blocked underneath. */
  selected?: boolean;
  /** The hour has already elapsed — still greyed and still clickable: staff book
   *  backdated/corrective entries against past hours often enough that disabling
   *  them outright was more friction than protection. */
  past?: boolean;
  /** Set when the whole court is out of service — the slot renders inert rather than
   *  letting staff fill in a booking the API would reject anyway. */
  offline?: boolean;
}) {
  const state = slotState(slot, { past, offline });
  const rate = slotRate(slot);
  // The dense cell's hour is already spelled out by the column header, so it spends
  // its two lines on what the header can't say: who holds the slot, and what it costs.
  // An unheld dense slot has no first line at all and shows the price on its own —
  // where the card variant, whose chips sit under no header, always leads with the hour.
  const label = dense
    ? slot.booking
      ? slot.booking.customerName
      : state === "blocked"
        ? "×"
        : null
    : slot.hour;
  // A past hour stays clickable — greyed out is enough of a signal, and blocking
  // the click outright stopped staff from making a legitimate backdated booking.
  // Only an offline court (under maintenance) actually gates the click.
  const inert = !slot.booking && !!offline;
  // An unpaid hold still takes the slot (it stays red), but staff need to spot it at a
  // glance — it may lapse and free the hour back up. A corner dot rather than a label,
  // so it fits a 30-minute cell as well as a full hour.
  const pending = slot.booking?.status === "pending";

  return (
    <button
      type="button"
      disabled={inert}
      title={slotTitle(slot, { past, offline })}
      onClick={onClick}
      aria-pressed={selected}
      className={`relative flex w-full flex-col items-center justify-center rounded-md px-1 text-center font-semibold leading-tight transition ${
        inert ? "cursor-not-allowed" : "cursor-pointer hover:brightness-95"
      } ${state === "past" ? "opacity-60" : ""} ${
        selected
          ? "ring-2 ring-brand-violet ring-offset-1 ring-offset-card"
          : ""
      } ${dense ? "h-9 min-w-[46px]" : "py-1.5"} ${SLOT_COLORS[state]}`}
    >
      {pending ? (
        <span
          className="pointer-events-none absolute -right-1 -top-1 flex size-2.5"
          aria-label="Pending payment"
        >
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-pending-text opacity-75" />
          <span className="relative inline-flex size-2.5 rounded-full border border-card bg-pending-text" />
        </span>
      ) : null}
      {label ? (
        <span className="max-w-full truncate text-[10.5px]">{label}</span>
      ) : null}
      {/* Demoted to a second line whenever something above it names the slot, so the
          price never competes with the customer for the cell. */}
      {rate ? (
        <span
          className={`max-w-full truncate ${
            label
              ? "mt-[1px] text-[9px] font-medium opacity-75"
              : "text-[10.5px]"
          }`}
        >
          {rate}
        </span>
      ) : null}
    </button>
  );
}
