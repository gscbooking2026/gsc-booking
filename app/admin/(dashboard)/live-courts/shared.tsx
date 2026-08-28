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
  hours: SlotHour[];
};

export type Snapshot = {
  courts: CourtSnapshot[];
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

export function slotState(slot: SlotHour) {
  if (slot.booking) return "booked" as const;
  if (slot.block) return "blocked" as const;
  return "open" as const;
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

export function slotTitle(slot: SlotHour) {
  const base = formatHour(slot.hour).full;
  const rate = slotRate(slot);
  const time = rate ? `${base} · ${rate}` : base;
  if (slot.booking) return `${time} · Booked — ${slot.booking.customerName} (${slot.booking.no})`;
  if (slot.block) return `${time} · Blocked for maintenance${slot.block.reason ? ` — ${slot.block.reason}` : ""}`;
  return `${time} · Open`;
}

const SLOT_COLORS = {
  booked: "bg-court-green text-white",
  blocked: "bg-pending-bg text-pending-text",
  open: "border border-border bg-muted",
} as const;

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
  disabled,
}: {
  slot: SlotHour;
  onClick: () => void;
  dense?: boolean;
  /** Set when the whole court is out of service — the slot renders inert rather than
   *  letting staff fill in a booking the API would reject anyway. */
  disabled?: boolean;
}) {
  const state = slotState(slot);
  const rate = slotRate(slot);
  const label = dense
    ? state === "booked"
      ? slot.booking!.customerName
      : state === "blocked"
        ? "×"
        : formatHour(slot.hour).full
    : slot.hour;

  return (
    <button
      type="button"
      disabled={disabled}
      title={disabled ? `Court under maintenance · ${slotTitle(slot)}` : slotTitle(slot)}
      onClick={onClick}
      className={`truncate rounded-md text-center font-semibold transition ${
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:brightness-95"
      } ${dense ? "h-9 w-full min-w-[46px] px-1 text-[10.5px]" : "py-1.5 text-[10.5px]"} ${SLOT_COLORS[state]} ${
        dense && state === "open" ? "text-transparent" : ""
      }`}
    >
      {label}
      {/* The card variant has room for a second line, so each hour carries its own
          price; the dense grid cell doesn't, and its open slots render label-less. */}
      {!dense && rate ? <span className="mt-[1px] block text-[9px] font-medium opacity-75">{rate}</span> : null}
    </button>
  );
}
