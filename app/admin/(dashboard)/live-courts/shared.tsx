"use client";

import { useEffect, useState } from "react";

export type Branch = { id: string; name: string };

export type SlotHour = {
  hour: string;
  fullCourtRate: string | null;
  perPersonRate: string | null;
  booking: { id: string; no: string; customerName: string } | null;
  block: { id: string; reason: string | null } | null;
};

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
    else groups.set(court.branch.id, { id: court.branch.id, name: court.branch.name, courts: [court] });
  }
  return [...groups.values()];
}

/** "13:00" → { display: "1", meridiem: "PM", full: "1:00 PM" }. A bare 24h number reads
 *  ambiguously in a dense header, so the grid shows the 12h number over its meridiem. */
export function formatHour(hour: string) {
  const h = Number(hour.slice(0, 2));
  const display = h % 12 === 0 ? 12 : h % 12;
  const meridiem = h < 12 ? "AM" : "PM";
  return { display: String(display), meridiem, full: `${display}:00 ${meridiem}` };
}

export type SlotState = "past" | "booked" | "blocked" | "open";

/** The browser's calendar date as "YYYY-MM-DD" — the same shape the board's date
 *  state uses, so the two compare as plain strings. Deliberately the machine's own
 *  clock: the counter's PC is the venue's clock as far as the board is concerned. */
export function localDateString(now: Date = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * Whether an hour on `dateStr` has already elapsed. The hour staff are currently in
 * still counts as bookable — a walk-in at 18:20 is a booking for the 18:00 slot — so
 * only strictly earlier hours are past.
 */
export function isPastHour(dateStr: string, hour: string, now: Date) {
  const today = localDateString(now);
  if (dateStr !== today) return dateStr < today;
  return Number(hour.slice(0, 2)) < now.getHours();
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
 * `past` outranks the rest; a court that's wholly out of service makes every one of
 * its remaining hours read as maintenance, same as an individually blocked one.
 */
export function slotState(slot: SlotHour, opts: { past?: boolean; offline?: boolean } = {}): SlotState {
  if (opts.past) return "past";
  if (slot.booking) return "booked";
  if (slot.block || opts.offline) return "blocked";
  return "open";
}

/** The rate a slot is sold at, preferring the full-court price and falling back to
 *  the per-person one for courts that only price that way. Trailing cents are
 *  dropped for whole amounts so the tiny slot label stays readable. */
export function slotRate(slot: SlotHour) {
  const raw = slot.fullCourtRate ?? slot.perPersonRate;
  if (raw == null) return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  return `$${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

export function slotTitle(slot: SlotHour, opts: { past?: boolean; offline?: boolean } = {}) {
  const base = formatHour(slot.hour).full;
  const rate = slotRate(slot);
  const time = rate ? `${base} · ${rate}` : base;
  // Even a past or offline hour still says who booked it — the tooltip is the only
  // place that detail survives once the cell greys out.
  const detail = slot.booking
    ? `Booked — ${slot.booking.customerName} (${slot.booking.no})`
    : slot.block
      ? `Blocked for maintenance${slot.block.reason ? ` — ${slot.block.reason}` : ""}`
      : opts.offline
        ? "Court under maintenance"
        : "Open";
  if (opts.past) return `${time} · Hour has passed — ${detail}`;
  return `${time} · ${detail}`;
}

/** Green = free to sell, red = taken, yellow = maintenance, grey = the hour is gone.
 *  Every state is a tinted chip of the same weight so no one colour shouts over the
 *  others across a wall of slots. */
const SLOT_COLORS: Record<SlotState, string> = {
  open: "border border-positive-text/30 bg-positive-bg text-positive-text",
  booked: "border border-danger-text/30 bg-danger-bg text-danger-text",
  blocked: "border border-pending-text/30 bg-pending-bg text-pending-text",
  past: "border border-border bg-muted text-muted-foreground",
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
  /** The hour has already elapsed — inert, since nothing can be sold into the past. */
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
  // Only *selling* an hour is gated. A booked slot always opens its booking, however
  // grey it is — staff look up who reserved yesterday's 8am as often as today's — and
  // block mode releases a maintenance hold by clicking the blocked slot itself.
  const inert = !slot.booking && (state === "past" || !!offline);

  return (
    <button
      type="button"
      disabled={inert}
      title={slotTitle(slot, { past, offline })}
      onClick={onClick}
      aria-pressed={selected}
      className={`flex w-full flex-col items-center justify-center rounded-md px-1 text-center font-semibold leading-tight transition ${
        inert ? "cursor-not-allowed" : "cursor-pointer hover:brightness-95"
      } ${state === "past" ? "opacity-60" : ""} ${
        selected ? "ring-2 ring-brand-violet ring-offset-1 ring-offset-card" : ""
      } ${
        dense ? "h-9 min-w-[46px]" : "py-1.5"
      } ${SLOT_COLORS[state]}`}
    >
      {label ? <span className="max-w-full truncate text-[10.5px]">{label}</span> : null}
      {/* Demoted to a second line whenever something above it names the slot, so the
          price never competes with the customer for the cell. */}
      {rate ? (
        <span
          className={`max-w-full truncate ${
            label ? "mt-[1px] text-[9px] font-medium opacity-75" : "text-[10.5px]"
          }`}
        >
          {rate}
        </span>
      ) : null}
    </button>
  );
}
