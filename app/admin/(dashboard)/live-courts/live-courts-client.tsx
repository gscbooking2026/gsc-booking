"use client";

import { type ReactNode, useMemo, useState, useSyncExternalStore } from "react";
import {
  filter,
  flatMap,
  includes,
  map,
  some,
  sortBy,
  without,
} from "lodash-es";
import {
  SESSION_DURATIONS_MINUTES,
  dateToHHMM,
  formatDurationMinutes,
  formatHourRanges,
  halfHoursFromStart,
} from "@/lib/time";
import useSWR from "swr";
import { toast } from "sonner";
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Grid2x2,
  LockOpen,
  MapPin,
  RefreshCw,
  Trophy,
  Wrench,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { fetcher } from "@/lib/fetcher";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BrandLoader } from "../_components/brand-loader";
import { RefreshBar } from "../_components/refresh-bar";
import { WalkInDrawer } from "../_components/walkin-drawer";
import { useConfirmClose } from "../_components/confirm-close";
import { BookingFeedRail } from "./booking-feed-rail";
import {
  type Branch,
  type CourtSnapshot,
  type FeedBooking,
  type FilterOption,
  type SlotHour,
  type Snapshot,
  SlotButton,
  cellHalfHours,
  formatHour,
  groupByBranch,
  isPastHour,
  localDateString,
  mergeAdjacentCells,
  useNow,
} from "./shared";

/** How often the board re-fetches on its own. Named so the poll and the hint that
 *  tells staff about it can't drift apart. */
const REFRESH_INTERVAL_MS = 30_000;

/** Remembers whether staff left Today's Revenue uncovered, so the choice survives a
 *  reload instead of re-hiding on every visit. Per-browser by design: it's a display
 *  preference for the machine at that counter, not an account setting. */
const REVENUE_REVEALED_KEY = "gsc.live-courts.revenue-revealed";

/**
 * localStorage read as an external store rather than mirrored into React state:
 * that keeps the server render (nothing revealed) and the first client render in
 * agreement, so there's no hydration mismatch and no setState-on-mount.
 *
 * Every accessor is wrapped — a private window, cleared site data or a full quota
 * all throw on plain access, and a covered card is the right answer whenever we
 * can't tell.
 */
const revealListeners = new Set<() => void>();

function readRevealed(key: string) {
  try {
    return window.localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

function writeRevealed(key: string, next: boolean) {
  try {
    window.localStorage.setItem(key, String(next));
  } catch {
    // Unavailable or full: the card still toggles for this visit, it just won't be
    // remembered on the next one.
  }
  // `storage` only fires in *other* tabs, so same-tab subscribers are told directly.
  for (const notify of revealListeners) notify();
}

function subscribeRevealed(onChange: () => void) {
  revealListeners.add(onChange);
  // A second tab open on the same board should follow along.
  window.addEventListener("storage", onChange);
  return () => {
    revealListeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

const ALL_BRANCHES = "__all__";
const ALL_COURT_TYPES = "__all__";
const ALL_GAMES = "__all__";

function shiftDate(dateStr: string, days: number) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function formatDateLabel(dateStr: string) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  return d.toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** The hours staff have picked out, always on one court and all of one kind.
 *  `branchId` and `code` ride along so the action bar can label the selection without
 *  re-finding the court in a snapshot that may have been refetched since. */
type Selection = {
  courtId: string;
  code: string;
  branchId: string;
  /** "open" hours can be booked or blocked; "blocked" ones can only be released. Not
   *  mixed, because there is no action that applies to both. */
  kind: "open" | "blocked";
  hours: string[];
};

/** "6:00 PM – 8:00 PM" — the range spelled out rather than every half-hour mark
 *  listed individually, so staff can check the selection against what the customer
 *  asked for before committing. */
function formatHourList(hours: string[]) {
  return formatHourRanges(hours);
}

/** The slice of `GET /api/admin/bookings`' response the feed rail needs —
 *  same endpoint and shape the Bookings page itself consumes. */
type RawBooking = {
  id: string;
  no: string;
  status: string;
  total: string;
  createdAt: string | null;
  createdBy: string | null;
  customer: { name: string };
  court: { id: string; code: string; branch: { name: string } };
  bookingSlots: { slotDate: string; hour: string }[];
};

export function LiveCourtsClient() {
  // The machine's calendar date, not the UTC one — east of UTC the small hours of a
  // shift would otherwise open the board on yesterday, with every hour reading as past.
  const [date, setDate] = useState(() => localDateString());
  const [branchId, setBranchId] = useState(ALL_BRANCHES);
  const [courtTypeId, setCourtTypeId] = useState(ALL_COURT_TYPES);
  const [gameId, setGameId] = useState(ALL_GAMES);
  // Clicking a free hour picks it out rather than acting on it: staff usually want a
  // run of them, and the bar that appears carries every action the old per-slot
  // chooser did. One click is still one selected hour, then Book.
  const [selection, setSelection] = useState<Selection | null>(null);
  const [bookSlot, setBookSlot] = useState<{
    branchId: string;
    courtId: string;
    hours: string[];
  } | null>(null);
  const [editBookingId, setEditBookingId] = useState<string | null>(null);
  // Booking selection is a single start slot (duration lives in the walk-in
  // drawer), but a maintenance block still needs to cover a whole evening in one
  // action — a net being replaced takes hours, not one half-hour — so the block
  // dialog gets its own duration picker starting from the clicked slot.
  const [blockTarget, setBlockTarget] = useState<{
    courtId: string;
    code: string;
    startHour: string;
  } | null>(null);
  const [blockDuration, setBlockDuration] = useState(60);
  const blockHours = blockTarget
    ? halfHoursFromStart(blockTarget.startHour, blockDuration)
    : [];
  const [blockReason, setBlockReason] = useState("");
  const blockCloseGuard = useConfirmClose(() => setBlockTarget(null));
  const [saving, setSaving] = useState(false);
  // Ticks every minute so hours grey out as the clock passes them.
  const now = useNow();

  const { data: branchData } = useSWR<{ branches: Branch[] }>(
    "/api/admin/branches",
    fetcher,
  );
  const branches = branchData?.branches ?? [];

  const query = new URLSearchParams({
    date,
    ...(branchId !== ALL_BRANCHES ? { branchId } : {}),
    ...(courtTypeId !== ALL_COURT_TYPES ? { courtTypeId } : {}),
    ...(gameId !== ALL_GAMES ? { gameId } : {}),
  });
  const snapshotKey = `/api/admin/live-courts?${query.toString()}`;
  // `keepPreviousData` leaves the previous day's board on screen while the next one
  // loads, so tracking which key the visible data actually came from is the only way
  // to tell the user their date/branch change is still in flight.
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const { data, isLoading, isValidating, mutate } = useSWR<Snapshot>(
    snapshotKey,
    fetcher,
    {
      refreshInterval: REFRESH_INTERVAL_MS,
      keepPreviousData: true,
      onSuccess: (_data, key) => setLoadedKey(key),
      onError: () => toast.error("Connection lost, retrying…"),
    },
  );
  const showingStale = loadedKey !== null && loadedKey !== snapshotKey;
  // The 30s background poll reuses the key, so it never trips this — only a date or
  // filter change the user is waiting on does.
  const loading = showingStale || (isLoading && !data);
  // A poll (or a window refocus) refreshing the board in place: the hairline bar says
  // so without taking the board away, which is what the full-screen loader is for.
  const refreshing = isValidating && !loading;

  const courts = useMemo(() => data?.courts ?? [], [data]);

  // New Bookings / Upcoming Bookings pull from the same endpoint the Bookings
  // page uses, rather than riding along in the live-courts snapshot — one
  // less thing that route has to know how to build. Scoped to the board's
  // date the same way the snapshot itself is.
  const { data: bookingsData } = useSWR<{ bookings: RawBooking[] }>(
    `/api/admin/bookings?dateFrom=${date}&dateTo=${date}`,
    fetcher,
    { refreshInterval: REFRESH_INTERVAL_MS },
  );
  const feedBookings = useMemo(() => {
    // Matches the board's own branch/court-type/game filters by construction:
    // `courts` is already the snapshot's filtered court list, so narrowing to
    // bookings on one of those courts narrows the same way the board did.
    const scopedCourtIds = new Set(map(courts, (c) => c.id));
    return sortBy(
      flatMap(bookingsData?.bookings ?? [], (b): FeedBooking[] => {
        if (b.status === "cancelled") return [];
        if (!scopedCourtIds.has(b.court.id)) return [];
        // A walk-in/Mini App booking's slots are always on one date, but filter
        // defensively rather than assume it — the endpoint doesn't do it for us.
        const daySlots = sortBy(
          filter(b.bookingSlots, (s) => s.slotDate.slice(0, 10) === date),
          "hour",
        );
        if (daySlots.length === 0) return [];
        return [
          {
            id: b.id,
            no: b.no,
            customerName: b.customer.name,
            courtCode: b.court.code,
            branchName: b.court.branch.name,
            startHour: dateToHHMM(daySlots[0].hour),
            durationMinutes: daySlots.length * 30,
            createdAt: b.createdAt,
            status: b.status,
            // Nothing stores booking channel directly — `createdBy` is only ever
            // set on the staff/walk-in write path (`createWalkInBooking`'s admin
            // caller); the customer-facing Mini App flow always leaves it null.
            source: b.createdBy == null ? "mini_app" : "walk_in",
            total: b.total,
          },
        ];
      }),
      "startHour",
    );
  }, [bookingsData, courts, date]);

  // The snapshot itself is always the raw half-hour breakdown (every start mark,
  // for the walk-in drawer's own picker); the board is the one place that wants
  // adjacent same-status halves collapsed back into a single 60-minute cell.
  const displayCourts = useMemo(
    () => map(courts, (c) => ({ ...c, hours: mergeAdjacentCells(c.hours) })),
    [courts],
  );
  const courtGroups = useMemo(
    () => groupByBranch(displayCourts),
    [displayCourts],
  );
  const summary = data?.summary;
  // The summary's own `bookedSlotsToday` counts half-hour units, so a single
  // two-hour reservation lands there as 4 — right for a slot figure, wrong under a
  // "Bookings" label. Counted off distinct booking ids on the board instead, which
  // also keeps it on the snapshot's scope: `courts` is already filtered by branch /
  // court type / sport server-side, same as the summary.
  const bookingsToday = useMemo(() => {
    const ids = new Set<string>();
    for (const court of courts) {
      for (const h of court.hours) if (h.booking) ids.add(h.booking.id);
    }
    return ids.size;
  }, [courts]);
  // Remaining and Played are the two halves of the day's work, counted in one
  // pass so they always reconcile: every booking on the board is in exactly one
  // of them, and the pair sums to Bookings Today by construction. Counting them
  // separately would let a rounding or boundary difference between the two put a
  // booking in both, or in neither.
  //
  // One per reservation, not per slot or hour, so a two-hour session counts once
  // exactly like a one-hour one. A booking is Played only once every one of its
  // slots has elapsed — so a session moves across in one step when it ends,
  // rather than sitting on both cards while its last half-hour is still being
  // played. A past date has everything Played; a future one, everything Remaining
  // (`isPastHour` compares the dates).
  const { bookingsRemaining, bookingsPlayed } = useMemo(() => {
    const all = new Set<string>();
    const unfinished = new Set<string>();
    for (const court of courts) {
      for (const h of court.hours) {
        if (!h.booking) continue;
        all.add(h.booking.id);
        if (!isPastHour(date, h.hour, now, h.durationMinutes)) {
          unfinished.add(h.booking.id);
        }
      }
    }
    return {
      bookingsRemaining: unfinished.size,
      bookingsPlayed: all.size - unfinished.size,
    };
  }, [courts, date, now]);
  // Always the full set from the server — narrowing the board never removes the
  // option you need to widen it again.
  const courtTypeOptions = data?.filterOptions.courtTypes ?? [];
  const gameOptions = data?.filterOptions.games ?? [];
  const filtersActive =
    branchId !== ALL_BRANCHES ||
    courtTypeId !== ALL_COURT_TYPES ||
    gameId !== ALL_GAMES;

  function clearFilters() {
    setBranchId(ALL_BRANCHES);
    setCourtTypeId(ALL_COURT_TYPES);
    setGameId(ALL_GAMES);
    clearSelection();
  }

  /** A selection belongs to one court on one date, so anything that redraws the
   *  board out from under it — a new date, a filter that may hide the court —
   *  drops it rather than leaving hours pending against a board you can't see. */
  function changeDate(next: string) {
    setDate(next);
    clearSelection();
  }

  function changeFilter(set: (v: string) => void) {
    return (v: string) => {
      set(v);
      clearSelection();
    };
  }

  /**
   * One POST per hour — the endpoint blocks a single slot — run in series so a
   * failure part-way leaves the earlier hours blocked and says which one stopped it,
   * rather than firing a burst and reporting an unattributable error.
   */
  async function submitBlock() {
    if (!blockTarget) return;
    setSaving(true);
    const failures: string[] = [];
    for (const hour of blockHours) {
      const res = await fetch("/api/admin/court-slot-blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courtId: blockTarget.courtId,
          slotDate: date,
          hour,
          reason: blockReason.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        failures.push(
          `${formatHour(hour).full}${body?.error ? ` (${body.error})` : ""}`,
        );
      }
    }
    setSaving(false);
    mutate();

    const blocked = blockHours.length - failures.length;
    if (failures.length) {
      toast.error(`Couldn't block ${failures.join(", ")}.`);
      // Leave the dialog open on a total failure so the reason staff typed survives.
      if (blocked === 0) return;
    }
    if (blocked > 0) {
      toast.success(
        blocked === 1
          ? `${blockTarget.code} at ${formatHour(blockHours[0]).full} blocked for maintenance.`
          : `${formatDurationMinutes(blocked * 30)} on ${blockTarget.code} blocked for maintenance.`,
      );
    }
    setBlockTarget(null);
    setBlockReason("");
    clearSelection();
  }

  /** Releases every hour in the selection, one DELETE each — same shape as blocking
   *  them, and for the same reason: the endpoint takes a single slot. */
  async function releaseSelection() {
    if (!selection) return;
    setSaving(true);
    const failures: string[] = [];
    for (const hour of selection.hours) {
      const params = new URLSearchParams({
        courtId: selection.courtId,
        slotDate: date,
        hour,
      });
      const res = await fetch(
        `/api/admin/court-slot-blocks?${params.toString()}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        failures.push(
          `${formatHour(hour).full}${body?.error ? ` (${body.error})` : ""}`,
        );
      }
    }
    setSaving(false);
    mutate();

    const released = selection.hours.length - failures.length;
    if (failures.length)
      toast.error(`Couldn't release ${failures.join(", ")}.`);
    if (released > 0) {
      toast.success(
        released === 1
          ? `${selection.code} at ${formatHour(selection.hours[0]).full} is open again.`
          : `${formatDurationMinutes(released * 30)} on ${selection.code} are open again.`,
      );
    }
    clearSelection();
  }

  function clearSelection() {
    setSelection(null);
  }

  /** A cell counts as selected only once every half-hour it represents is — a merged
   *  60-minute cell is really two reservation units, and a click has to act on both
   *  or the booking it produces would silently be missing half an hour. */
  function isSelected(court: CourtSnapshot, slot: SlotHour) {
    if (selection?.courtId !== court.id) return false;
    return cellHalfHours(slot).every((h) => includes(selection.hours, h));
  }

  /**
   * An open cell is a single start-slot pick, not a range: duration is now chosen
   * in the walk-in drawer (and, for a maintenance block, in the dialog's own
   * duration picker), so clicking a new open cell replaces the pick rather than
   * building up a multi-hour selection — clicking the picked cell again clears it.
   *
   * A blocked cell (releasing an existing maintenance hold) has no downstream
   * duration step, so it keeps the old multi-select-and-toggle behaviour: staff
   * pick out exactly the rows they want to release, together, in one action.
   * Picking a cell on another court — or of the other kind — starts a fresh
   * selection there, same as before.
   */
  function toggleSelected(court: CourtSnapshot, slot: SlotHour) {
    const kind = slot.block ? "blocked" : "open";
    const cellHours = cellHalfHours(slot);

    if (kind === "open") {
      setSelection((current) => {
        const alreadyPicked =
          current?.courtId === court.id &&
          current.kind === "open" &&
          current.hours.length === cellHours.length &&
          cellHours.every((h) => includes(current.hours, h));
        return alreadyPicked
          ? null
          : {
              courtId: court.id,
              code: court.code,
              branchId: court.branch.id,
              kind,
              hours: cellHours,
            };
      });
      return;
    }

    setSelection((current) => {
      if (!current || current.courtId !== court.id || current.kind !== kind) {
        return {
          courtId: court.id,
          code: court.code,
          branchId: court.branch.id,
          kind,
          hours: cellHours,
        };
      }
      const anySelected = some(cellHours, (h) => includes(current.hours, h));
      const hours = anySelected
        ? without(current.hours, ...cellHours)
        : sortBy([...current.hours, ...cellHours]);
      return hours.length ? { ...current, hours } : null;
    });
  }

  function handleSlotClick(court: CourtSnapshot, slot: SlotHour) {
    // Opening a booking comes first and is never gated: an hour that has passed, or a
    // court since taken out of service, doesn't make its booking any less editable.
    if (slot.booking) {
      setEditBookingId(slot.booking.id);
      return;
    }

    // The slot buttons already render inert for an offline court; this keeps the
    // invariant if some other caller ever reaches this handler.
    if (court.status !== "active") {
      toast.error(
        `${court.code} is under maintenance — end the maintenance window to take bookings.`,
      );
      return;
    }

    // A past hour is still selectable — staff make backdated/corrective bookings
    // against it often enough that blocking the click was more friction than
    // protection. The board still greys it out so it reads as already elapsed.
    toggleSelected(court, slot);
  }

  /** Books the whole selection as one reservation. The drawer opens with the hours
   *  already ticked, so staff only fill in who it's for. */
  function bookSelection() {
    if (!selection) return;
    setBookSlot({
      branchId: selection.branchId,
      courtId: selection.courtId,
      hours: selection.hours,
    });
  }

  function blockSelection() {
    if (!selection) return;
    setBlockReason("");
    // Start the dialog's duration at whatever the clicked cell itself spans (30 or
    // 60 minutes) — staff extend it from there if the maintenance covers more.
    setBlockDuration(selection.hours.length * 30);
    setBlockTarget({
      courtId: selection.courtId,
      code: selection.code,
      startHour: selection.hours[0],
    });
  }

  return (
    <div>
      <RefreshBar active={refreshing} />

      {/* Three independently scrolling regions, side by side: Live Courts
          (title through the grid, all of it), New Bookings, and Upcoming
          Bookings (both inside the rail) — none of them scroll the page
          itself, which stays pinned to the viewport. */}
      <div className="flex items-start">
        {/* py-5/lg:py-7 lives here rather than on `main` — padding on the
            scroll container itself scrolls with its content (so the last
            court card gets real breathing room at the bottom), where padding
            on `main` would sit outside this box's own height calc and get
            clipped by the shell's overflow-hidden instead. */}
        <div className="sticky top-0 h-screen min-w-0 flex-1 overflow-y-auto py-5 lg:py-7">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1
                className="text-[21px] uppercase"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Live Courts
              </h1>
              {/* Just the date — what a click does is spelled out by the legend hint
                  that sits directly above the slots. */}
              <p className="mt-1 flex items-center gap-2 text-[12.5px] text-muted-foreground">
                {formatDateLabel(date)}
                {/* One slot doing two jobs: at rest it teaches staff the board keeps itself
                    current, and it turns into the live status the moment it does. */}
                <span
                  aria-live="polite"
                  className={`text-[11px] font-semibold uppercase tracking-wide transition-colors duration-300 ${
                    refreshing
                      ? "text-brand-violet"
                      : "text-muted-foreground/70"
                  }`}
                >
                  {refreshing
                    ? "Updating…"
                    : `Auto-refreshes every ${REFRESH_INTERVAL_MS / 1000}s`}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                onClick={() => changeDate(shiftDate(date, -1))}
                aria-label="Previous day"
              >
                <ChevronLeft />
              </Button>
              <DatePicker value={date} onChange={(v) => v && changeDate(v)} />
              <Button
                variant="outline"
                size="icon"
                onClick={() => changeDate(shiftDate(date, 1))}
                aria-label="Next day"
              >
                <ChevronRight />
              </Button>
              {/* The 30s poll covers the normal case; this is for the moment staff take a
                  booking at the counter and want the board to agree with them now. */}
              <Button
                variant="outline"
                size="icon"
                onClick={() => mutate()}
                disabled={refreshing}
                aria-label="Refresh board"
                title={
                  refreshing
                    ? "Refreshing…"
                    : `Refresh now — the board also refreshes on its own every ${REFRESH_INTERVAL_MS / 1000} seconds`
                }
              >
                <RefreshCw className={refreshing ? "animate-spin" : ""} />
              </Button>
            </div>
          </div>

          {/* Two-up on an iPad in portrait — four of these across a 700px column leaves
              the figures wrapping mid-number. */}
          <div className="mb-6 grid grid-cols-2 gap-3.5 lg:grid-cols-4">
            <StatCard
              label="Bookings Today"
              value={summary ? bookingsToday.toString() : undefined}
              tone="brand"
            />
            {/* Court green: the day's live half — what the venue still has to
                deliver — against the neutral grey of what it already has. */}

            <StatCard
              label="Bookings Pasted"
              value={summary ? bookingsPlayed.toString() : undefined}
              tone="done"
              hint="Bookings that have already finished"
            />
            <StatCard
              label="Bookings Remaining"
              value={summary ? bookingsRemaining.toString() : undefined}
              tone="active"
              hint="Bookings that haven't finished yet — on court now or still to come"
            />
            {/* The one figure on the board a customer at the counter can read over
                a staff member's shoulder, so it stays covered until asked for. */}
            <StatCard
              label="Today's Revenue"
              value={summary ? formatCurrency(summary.revenueToday) : undefined}
              tone="brand"
              maskable
              storageKey={REVENUE_REVEALED_KEY}
            />
          </div>

          <SlotsToolbar
            className="mb-3.5"
            filters={
              <>
                <FilterSelect
                  value={branchId}
                  onChange={changeFilter(setBranchId)}
                  allValue={ALL_BRANCHES}
                  allLabel="All branches"
                  icon={MapPin}
                  options={branches}
                />
                <FilterSelect
                  value={courtTypeId}
                  onChange={changeFilter(setCourtTypeId)}
                  allValue={ALL_COURT_TYPES}
                  allLabel="All court types"
                  icon={Grid2x2}
                  options={courtTypeOptions}
                />
                <FilterSelect
                  value={gameId}
                  onChange={changeFilter(setGameId)}
                  allValue={ALL_GAMES}
                  allLabel="All sports"
                  icon={Trophy}
                  options={gameOptions}
                />
                {filtersActive ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={clearFilters}
                    className="-ml-1 text-[11.5px]"
                  >
                    <X />
                    Clear
                  </Button>
                ) : null}
              </>
            }
          />

          {/* Nothing to draw on the very first load — the page-wide loader below is
              covering the screen until the first snapshot lands. */}
          {isLoading && courts.length === 0 ? (
            <div className="min-h-[40vh]" />
          ) : courts.length === 0 ? (
            <div className="rounded-[14px] border border-dashed border-border bg-card p-10 text-center text-[13px] text-muted-foreground">
              {filtersActive ? (
                <>
                  No courts match these filters.{" "}
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="cursor-pointer font-semibold text-foreground underline"
                  >
                    Clear filters
                  </button>
                </>
              ) : (
                <>No courts configured yet — add one under Settings → Courts.</>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {map(courtGroups, (branch) => (
                <div key={branch.id}>
                  <h2 className="mb-2 text-[10px] font-bold uppercase tracking-wide text-brand-violet">
                    {branch.name}
                  </h2>
                  <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
                    {map(branch.courts, (court) => (
                      <div
                        key={court.id}
                        className="rounded-[14px] border border-border bg-card p-3.5"
                      >
                        <div className="mb-2.5 flex items-center justify-between">
                          {/* The branch heading above carries the venue, so the card only
                              needs the court code — plus the game it's set up for, which
                              the code alone doesn't always spell out. */}
                          <div className="min-w-0 truncate text-[13px] font-bold uppercase">
                            {court.code}
                            {court.game ? (
                              <span className="ml-1.5 text-[11px] font-medium normal-case text-muted-foreground">
                                {court.game.name}
                              </span>
                            ) : null}
                          </div>
                          {/* shrink-0 + whitespace-nowrap: at auto-fill's narrower card
                              widths the badge would otherwise wrap its own text instead
                              of ceding space to the name beside it, which already
                              truncates for exactly this squeeze. */}
                          <span className="shrink-0 whitespace-nowrap rounded-full bg-[#EDE8FB] px-2 py-[3px] text-[10px] font-bold uppercase text-brand-violet">
                            {court.courtType.name}
                          </span>
                        </div>
                        {court.status !== "active" ? (
                          <p className="mb-2 text-[11px] font-semibold uppercase text-pending-text">
                            Under maintenance
                          </p>
                        ) : null}
                        {court.hours.length === 0 ? (
                          <p className="text-[12px] text-muted-foreground">
                            No hours configured for this date.
                          </p>
                        ) : (
                          // flex-wrap rather than a fixed grid: a 60-minute cell takes a
                          // quarter-row (4 across), a 30-minute cell takes an eighth — so
                          // a split hour's two halves sit side by side under the same
                          // column width a merged hour would take, and the row still wraps
                          // every 4 hours' worth regardless of how many are split.
                          <div className="flex flex-wrap gap-[5px]">
                            {map(court.hours, (h) => (
                              <div
                                key={h.hour}
                                style={{
                                  flexBasis:
                                    h.durationMinutes === 60
                                      ? "calc(25% - 3.75px)"
                                      : "calc(12.5% - 4.375px)",
                                }}
                                className="shrink-0 grow-0"
                              >
                                <SlotButton
                                  slot={h}
                                  offline={court.status !== "active"}
                                  past={isPastHour(
                                    date,
                                    h.hour,
                                    now,
                                    h.durationMinutes,
                                  )}
                                  selected={isSelected(court, h)}
                                  onClick={() => handleSlotClick(court, h)}
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* `main` no longer carries vertical padding (see dashboard-shell.tsx),
            so this only has to cancel its horizontal padding to bleed to the
            right edge of the viewport — the grid beside it keeps that same
            horizontal padding untouched. */}
        <aside className="sticky top-0 hidden h-screen w-82.5 shrink-0 -mr-4 lg:-mr-8 xl:block">
          <BookingFeedRail
            bookings={feedBookings}
            now={now}
            onOpenBooking={setEditBookingId}
          />
        </aside>
      </div>

      {/* Rides above the board rather than inside it: the selection is usually made
          by scrolling down a long list of courts, and the action for it has to stay
          reachable from wherever that ended up. */}
      {selection ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4">
          {/* Sized well above the board's own type: it's a counter-height control staff
              hit with a mouse in a hurry, and it has to read from a step back. */}
          <div className="pointer-events-auto flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl border border-border bg-card px-6 py-4 shadow-[0_16px_44px_-14px_rgba(0,0,0,0.4)]">
            <div className="min-w-0">
              <div className="text-[16px] font-bold leading-tight">
                {selection.code} ·{" "}
                {formatDurationMinutes(selection.hours.length * 30)}{" "}
                {selection.kind === "blocked" ? "blocked" : "selected"}
              </div>
              <div className="mt-1 truncate text-[13px] leading-tight text-muted-foreground">
                {formatHourList(selection.hours)}
              </div>
            </div>
            {/* A blocked hour can only be released — offering Book beside it would be a
                button that always fails. */}
            <div className="flex items-center gap-2.5 text-[14px]">
              {selection.kind === "blocked" ? (
                <Button
                  size="lg"
                  className="h-11 px-5 text-[14px]"
                  disabled={saving}
                  onClick={releaseSelection}
                >
                  <LockOpen className="size-[18px]" />
                  {saving ? "Releasing…" : "Release block"}
                </Button>
              ) : (
                <>
                  <Button
                    size="lg"
                    className="h-11 px-5 text-[14px]"
                    onClick={bookSelection}
                  >
                    <CalendarPlus className="size-[18px]" />
                    Book
                  </Button>
                  <Button
                    size="lg"
                    variant="outline"
                    className="h-11 px-5 text-[14px]"
                    onClick={blockSelection}
                  >
                    <Wrench className="size-[18px]" />
                    Block
                  </Button>
                </>
              )}
              <Button
                size="lg"
                variant="ghost"
                className="h-11 px-5 text-[14px]"
                onClick={clearSelection}
              >
                <X className="size-[18px]" />
                Clear
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <WalkInDrawer
        open={!!bookSlot}
        onOpenChange={(open) => !open && setBookSlot(null)}
        onSaved={() => {
          clearSelection();
          mutate();
        }}
        prefill={
          bookSlot
            ? {
                branchId: bookSlot.branchId,
                courtId: bookSlot.courtId,
                date,
                hours: bookSlot.hours,
              }
            : undefined
        }
      />

      {/* Editing an existing booking is the same drawer in its edit mode — kept
          separate from the walk-in one above so neither re-seeds the other.
          Every way into an existing booking from this board (a booked cell, a
          row in the feed rail) lands here rather than on a read-only dialog:
          staff open a booking to change it, and the extra step to get from
          viewing to editing was the whole of what that dialog added. */}
      <WalkInDrawer
        open={!!editBookingId}
        onOpenChange={(open) => !open && setEditBookingId(null)}
        onSaved={mutate}
        editBookingId={editBookingId}
      />

      {/* Same full-screen splash the route-level loading.tsx shows, reused for the
          client-side refetches it can't cover — changing the date or a filter reads
          as loading the page, so it should look like it. */}
      {loading ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#F5F6F8]/75 backdrop-blur-[2px]">
          <BrandLoader />
        </div>
      ) : null}

      <Dialog
        open={!!blockTarget}
        onOpenChange={blockCloseGuard.handleOpenChange}
      >
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Block slot for maintenance</DialogTitle>
            <DialogDescription>
              {blockTarget
                ? `${blockTarget.code} · ${formatDateLabel(date)} at ${formatHourList(blockHours)}`
                : ""}{" "}
              — this window stops accepting new bookings. It won&apos;t take the
              whole court offline.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label>Duration</Label>
            <div className="flex flex-wrap gap-1.5">
              {SESSION_DURATIONS_MINUTES.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setBlockDuration(d)}
                  className={cn(
                    "min-h-8 rounded-md border px-2.5 text-[12px] font-semibold",
                    blockDuration === d
                      ? "border-brand-blue bg-brand-blue text-white"
                      : "border-border text-foreground hover:bg-muted",
                  )}
                >
                  {formatDurationMinutes(d)}
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="block-reason">Reason (optional)</Label>
            <Input
              id="block-reason"
              value={blockReason}
              onChange={(e) => setBlockReason(e.target.value)}
              placeholder="e.g. Net replacement"
              maxLength={255}
            />
          </div>
          <DialogFooter>
            <Button onClick={submitBlock} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>

          {blockCloseGuard.confirmDialog}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * One "All X / a specific X" dropdown in the board's filter bar. The three of them are
 * identical apart from their option list, so they share this. The leading icon tells
 * them apart at a glance — three same-width grey pills in a row otherwise read as one
 * undifferentiated control — and a narrowed filter picks up the brand accent so it's
 * obvious the board is showing a subset. This is what the board uses; `FilterChips`
 * below is the flat alternative.
 */
function FilterSelect({
  value,
  onChange,
  allValue,
  allLabel,
  options,
  icon: Icon,
}: {
  value: string;
  onChange: (v: string) => void;
  allValue: string;
  allLabel: string;
  options: FilterOption[];
  icon: typeof MapPin;
}) {
  const active = value !== allValue;

  return (
    <Select
      value={value}
      onValueChange={(v) => v && onChange(v)}
      items={{
        [allValue]: allLabel,
        ...Object.fromEntries(map(options, (o) => [o.id, o.name])),
      }}
    >
      <SelectTrigger
        className={cn(
          "w-[170px] text-[12.5px] font-medium",
          active
            ? "border-brand-violet/45 bg-[#EDE8FB] text-brand-violet [&_svg]:text-brand-violet"
            : "[&_svg]:text-muted-foreground",
        )}
      >
        <Icon className="size-3.5" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={allValue}>{allLabel}</SelectItem>
        {map(options, (o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * The same one-of-many filter as `FilterSelect`, laid out flat: every option is on
 * screen as a chip instead of behind a dropdown. With one or two branches and a
 * handful of court types and sports, the whole option set is smaller than the menu
 * that used to hide it — so picking a filter is one click rather than open-then-pick,
 * and the board says what it *could* be narrowed to without being opened.
 *
 * Not currently on the board — the dropdowns were kept. Retained as the ready-made
 * swap for when having every option visible beats the more compact control, which
 * is a live question while branches and sports are still few.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- deliberately kept, see above
function FilterChips({
  name,
  value,
  onChange,
  allValue,
  allLabel,
  options,
  icon: Icon,
}: {
  /** Names the group for screen readers — sighted users get the icon, which is the
   *  same one the dropdown version leads with. */
  name: string;
  value: string;
  onChange: (v: string) => void;
  allValue: string;
  allLabel: string;
  options: FilterOption[];
  icon: typeof MapPin;
}) {
  const active = value !== allValue;

  return (
    <div
      role="group"
      aria-label={name}
      className="flex flex-wrap items-center gap-1.5"
    >
      <Icon
        aria-hidden
        className={cn(
          "mr-0.5 size-3.5 shrink-0",
          active ? "text-brand-violet" : "text-muted-foreground",
        )}
      />
      {map(
        [{ id: allValue, name: allLabel }, ...options],
        (o: FilterOption) => {
          const selected = value === o.id;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => onChange(o.id)}
              aria-pressed={selected}
              className={cn(
                "cursor-pointer rounded-full border px-2.5 py-[3px] text-[11.5px] transition outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                selected
                  ? "border-brand-violet/45 bg-[#EDE8FB] font-semibold text-brand-violet"
                  : "border-border bg-card font-medium text-muted-foreground hover:border-brand-violet/40 hover:text-foreground",
              )}
            >
              {o.name}
            </button>
          );
        },
      )}
    </div>
  );
}

/** Caps the slots section: the controls that narrow the board on the left, what the
 *  colours mean and how the board is worked over on the right. The filters lead
 *  because they're the half staff actually touch — the legend is read once. */
function SlotsToolbar({
  filters,
  className = "",
}: {
  /** The branch / court type / game choices. They sit here rather than up by the
   *  date picker because they change which courts the board draws, same as the
   *  selection controls beside them. */
  filters: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-border pb-3 text-[11px] text-muted-foreground ${className}`}
    >
      <div className="min-w-[280px] flex gap-1.5">{filters}</div>

      {/* Capped measure rather than shrink-to-fit: the paragraph below would
          otherwise set this column's width and push the filters into a sliver. */}
      <div className="w-full shrink-0 lg:w-[340px]">
        <div className="flex flex-wrap items-center gap-4">
          <LegendSwatch
            className="border border-positive-text/30 bg-positive-bg"
            label="Open"
          />
          <LegendSwatch
            className="border border-danger-text/30 bg-danger-bg"
            label="Booked"
          />
          <LegendSwatch
            className="border border-pending-text/30 bg-pending-bg"
            label="Maintenance"
          />
          <LegendSwatch
            className="border border-border bg-muted"
            label="Hour passed"
          />
          <LegendSwatch
            className="border border-border bg-[repeating-linear-gradient(135deg,var(--color-muted)_0_5px,color-mix(in_oklab,var(--color-foreground)_8%,var(--color-muted))_5px_10px)]"
            label="Passed · booked"
          />
        </div>
        <p className="mt-1.5 leading-snug">
          Each square is one hour on that court — split into two half-hour
          squares whenever a session doesn&apos;t fill the whole hour. Click the
          time the customer wants to start; the bar at the bottom books it
          (duration comes next, in the booking form) or blocks it for
          maintenance. Click a booked slot to open its booking; time that has
          already passed can&apos;t be sold, but its bookings still open.
        </p>
      </div>
    </div>
  );
}

function LegendSwatch({
  className,
  label,
}: {
  className: string;
  label: string;
}) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-3 w-3 rounded-[3px] ${className}`} />
      {label}
    </span>
  );
}

/** The colour a card is coded with: a rail down its leading edge, so four
 *  figures in a row are told apart by shape and colour before any of them is
 *  read. "active" is the court green the board itself uses for a live slot, and
 *  marks the figure that is still in front of staff rather than behind them.
 *  "brand" also renders its figure in the brand gradient — reserved for the two
 *  headline numbers, since making all four gradient would flatten the
 *  distinction it exists to draw. */
type StatTone = "brand" | "active" | "done" | "neutral";

const TONE_RAILS: Record<StatTone, string> = {
  brand: "brand-gradient-bg",
  active: "bg-court-green",
  done: "bg-muted-foreground/40",
  neutral: "bg-border",
};

/** The figure itself carries the same colour as the rail beside it, so the four
 *  cards read as four different things from across the counter rather than as
 *  one grey row with a stripe. Deliberately only the value: the card stays on
 *  the neutral surface every other card in the admin uses, and tinting the whole
 *  box would make the summary row shout over the board it summarises. */
const TONE_VALUES: Record<StatTone, string> = {
  brand: "brand-gradient-text",
  active: "text-court-green",
  // Finished work, stated but not competing with what is still to come.
  done: "text-muted-foreground",
  neutral: "text-foreground",
};

/** `value` is undefined until the snapshot lands — that renders as a skeleton
 *  rather than an em dash, which would read as a real zero-ish figure. A
 *  `maskable` card keeps its figure covered until the checkbox beside its
 *  label is ticked. */
function StatCard({
  label,
  value,
  tone = "neutral",
  hint,
  maskable,
  storageKey,
}: {
  label: string;
  value?: string;
  tone?: StatTone;
  /** Spelled out on hover — the label alone can't say which slots a count covers. */
  hint?: string;
  maskable?: boolean;
  /** localStorage key the reveal state is remembered under. Without one the card
   *  still toggles, it just forgets on reload. */
  storageKey?: string;
}) {
  const revealed = useSyncExternalStore(
    subscribeRevealed,
    () => (storageKey ? readRevealed(storageKey) : false),
    // Nothing is ever revealed in the server render — there is no storage to ask.
    () => false,
  );
  // Covered only once there is something to cover: while the snapshot is still in
  // flight the card shows its skeleton like any other.
  const masked = maskable && !revealed && value !== undefined;
  const labelClass =
    "flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground";

  return (
    <div
      // overflow-hidden is what lets the rail sit flush in the corners rather
      // than squaring them off.
      className="card-shadow card-lift relative overflow-hidden rounded-[14px] border border-border bg-card"
      title={hint}
    >
      <span
        aria-hidden
        className={`absolute inset-y-0 left-0 w-[3px] ${TONE_RAILS[tone]}`}
      />
      <div className="py-4 pl-[19px] pr-4">
        {maskable ? (
          // The label is the checkbox's own <label>, so the whole line is the hit
          // target — a bare 16px box is a poor one on a counter tablet.
          <label
            className={`${labelClass} cursor-pointer`}
            title={revealed ? `Hide ${label}` : `Show ${label}`}
          >
            <Checkbox
              checked={revealed}
              onCheckedChange={(checked) =>
                storageKey ? writeRevealed(storageKey, checked) : undefined
              }
            />
            {label}
          </label>
        ) : (
          <div className={labelClass}>{label}</div>
        )}

        <div
          className={`mt-2 text-[32px] leading-[1.05] ${
            // A covered figure is dots, not a number — colouring those the
            // tone's colour would draw the eye to exactly the card the mask
            // exists to keep quiet.
            masked ? "text-muted-foreground" : TONE_VALUES[tone]
          }`}
          style={{
            fontFamily: "var(--font-display)",
            // The board re-polls every 30 seconds; proportional digits make the
            // figure twitch sideways each time one changes width.
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {value === undefined ? (
            <Skeleton className="my-1 h-8 w-20" />
          ) : masked ? (
            // Dots, not blocks: the loading state directly above is already a
            // grey block, and two blocky placeholders on one card would read as
            // the same state. Never the real figure blurred or clipped — that
            // would put the amount in the DOM for anyone who opens inspector.
            <span className="tracking-[0.12em]">••••</span>
          ) : (
            value
          )}
        </div>
      </div>
    </div>
  );
}
