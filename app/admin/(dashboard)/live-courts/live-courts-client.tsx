"use client";

import { type ReactNode, useMemo, useState } from "react";
import { filter, includes, map, sortBy, sumBy } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Grid2x2,
  LayoutGrid,
  ListChecks,
  LockOpen,
  MapPin,
  RefreshCw,
  Rows3,
  Trophy,
  Wrench,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { cn } from "@/lib/utils";
import { BrandLoader } from "../_components/brand-loader";
import { RefreshBar } from "../_components/refresh-bar";
import { WalkInDrawer } from "../_components/walkin-drawer";
import { useConfirmClose } from "../_components/confirm-close";
import { BookingDetailDialog } from "../bookings/booking-detail-dialog";
import { AvailabilityGrid } from "./availability-grid";
import {
  type Branch,
  type CourtSnapshot,
  type FilterOption,
  type SlotHour,
  type Snapshot,
  SlotButton,
  formatHour,
  groupByBranch,
  isPastHour,
  localDateString,
  useNow,
} from "./shared";

/** How often the board re-fetches on its own. Named so the poll and the hint that
 *  tells staff about it can't drift apart. */
const REFRESH_INTERVAL_MS = 30_000;

const ALL_BRANCHES = "__all__";
const ALL_COURT_TYPES = "__all__";
const ALL_GAMES = "__all__";

type View = "court" | "branch";

function shiftDate(dateStr: string, days: number) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function formatDateLabel(dateStr: string) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  return d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
}

/** The hours staff have picked out, always on one court. `branchId` and `code` ride
 *  along so the action bar can label the selection without re-finding the court in a
 *  snapshot that may have been refetched since. */
type Selection = { courtId: string; code: string; branchId: string; hours: string[] };

/** "6:00 PM, 7:00 PM, 8:00 PM" — the hours spelled out rather than counted, so staff
 *  can check the selection against what the customer asked for before committing. */
function formatHourList(hours: string[]) {
  return map(hours, (h) => formatHour(h).full).join(", ");
}

export function LiveCourtsClient() {
  // The machine's calendar date, not the UTC one — east of UTC the small hours of a
  // shift would otherwise open the board on yesterday, with every hour reading as past.
  const [date, setDate] = useState(() => localDateString());
  const [branchId, setBranchId] = useState(ALL_BRANCHES);
  const [courtTypeId, setCourtTypeId] = useState(ALL_COURT_TYPES);
  const [gameId, setGameId] = useState(ALL_GAMES);
  const [view, setView] = useState<View>("court");
  // Staff pick a run of hours before booking them as one reservation, so the pending
  // booking is a set of hours on a single court — a booking can't span two courts.
  const [selectMode, setSelectMode] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [bookSlot, setBookSlot] = useState<{ branchId: string; courtId: string; hours: string[] } | null>(null);
  // What a plain click on a sellable slot opens: a small chooser, since the same
  // square is both the thing you sell and the thing you take offline. Block mode
  // stays as the shortcut for doing a run of them without the extra click.
  const [slotChoice, setSlotChoice] = useState<{ court: CourtSnapshot; slot: SlotHour } | null>(null);
  const [detailBookingId, setDetailBookingId] = useState<string | null>(null);
  const [editBookingId, setEditBookingId] = useState<string | null>(null);
  // Hours rather than one hour: the same dialog blocks a whole selection, with one
  // reason covering the lot — a net being replaced takes the evening, not an hour.
  const [blockTarget, setBlockTarget] = useState<{ courtId: string; code: string; hours: string[] } | null>(null);
  const [blockReason, setBlockReason] = useState("");
  const blockCloseGuard = useConfirmClose(() => setBlockTarget(null));
  const [saving, setSaving] = useState(false);
  // Ticks every minute so hours grey out as the clock passes them.
  const now = useNow();

  const { data: branchData } = useSWR<{ branches: Branch[] }>("/api/admin/branches", fetcher);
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
  const { data, isLoading, isValidating, mutate } = useSWR<Snapshot>(snapshotKey, fetcher, {
    refreshInterval: REFRESH_INTERVAL_MS,
    keepPreviousData: true,
    onSuccess: (_data, key) => setLoadedKey(key),
    onError: () => toast.error("Connection lost, retrying…"),
  });
  const showingStale = loadedKey !== null && loadedKey !== snapshotKey;
  // The 30s background poll reuses the key, so it never trips this — only a date or
  // filter change the user is waiting on does.
  const loading = showingStale || (isLoading && !data);
  // A poll (or a window refocus) refreshing the board in place: the hairline bar says
  // so without taking the board away, which is what the full-screen loader is for.
  const refreshing = isValidating && !loading;

  const courts = useMemo(() => data?.courts ?? [], [data]);
  const courtGroups = useMemo(() => groupByBranch(courts), [courts]);
  const summary = data?.summary;
  // The server counts every open hour on the date; "Available Now" means the ones
  // staff can still sell, so elapsed hours come back off the total here — otherwise
  // the figure disagrees with the green squares underneath it.
  const availableNow = useMemo(() => {
    if (!summary) return undefined;
    const past = sumBy(courts, (court) =>
      court.status !== "active"
        ? 0
        : filter(court.hours, (h) => !h.booking && !h.block && isPastHour(date, h.hour, now)).length,
    );
    return summary.availableSlotsToday - past;
  }, [summary, courts, date, now]);
  // Always the full set from the server — narrowing the board never removes the
  // option you need to widen it again.
  const courtTypeOptions = data?.filterOptions.courtTypes ?? [];
  const gameOptions = data?.filterOptions.games ?? [];
  const filtersActive = branchId !== ALL_BRANCHES || courtTypeId !== ALL_COURT_TYPES || gameId !== ALL_GAMES;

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
    for (const hour of blockTarget.hours) {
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
        failures.push(`${formatHour(hour).full}${body?.error ? ` (${body.error})` : ""}`);
      }
    }
    setSaving(false);
    mutate();

    const blocked = blockTarget.hours.length - failures.length;
    if (failures.length) {
      toast.error(`Couldn't block ${failures.join(", ")}.`);
      // Leave the dialog open on a total failure so the reason staff typed survives.
      if (blocked === 0) return;
    }
    if (blocked > 0) {
      toast.success(
        blocked === 1
          ? `${blockTarget.code} at ${formatHour(blockTarget.hours[0]).full} blocked for maintenance.`
          : `${blocked} hours on ${blockTarget.code} blocked for maintenance.`,
      );
    }
    setBlockTarget(null);
    setBlockReason("");
    clearSelection();
  }

  async function unblock(court: CourtSnapshot, hour: string) {
    const params = new URLSearchParams({ courtId: court.id, slotDate: date, hour });
    const res = await fetch(`/api/admin/court-slot-blocks?${params.toString()}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      toast.error(body?.error ?? "Failed to unblock slot.");
      return;
    }
    toast.success(`${court.code} at ${formatHour(hour).full} is open again.`);
    mutate();
  }

  function clearSelection() {
    setSelection(null);
  }

  function isSelected(court: CourtSnapshot, slot: SlotHour) {
    return selection?.courtId === court.id && includes(selection.hours, slot.hour);
  }

  /** Adds or removes an hour. Picking an hour on another court starts a fresh
   *  selection there — a booking covers one court, so the two can't be combined. */
  function toggleSelected(court: CourtSnapshot, slot: SlotHour) {
    setSelection((current) => {
      if (!current || current.courtId !== court.id) {
        return { courtId: court.id, code: court.code, branchId: court.branch.id, hours: [slot.hour] };
      }
      const hours = includes(current.hours, slot.hour)
        ? filter(current.hours, (h) => h !== slot.hour)
        : sortBy([...current.hours, slot.hour]);
      return hours.length ? { ...current, hours } : null;
    });
  }

  function handleSlotClick(court: CourtSnapshot, slot: SlotHour) {
    const time = formatHour(slot.hour).full;

    // Opening a booking comes first and is never gated: an hour that has passed, or a
    // court since taken out of service, doesn't make its booking any less viewable.
    if (slot.booking) {
      setDetailBookingId(slot.booking.id);
      return;
    }

    // The slot buttons already render inert for an offline court; this keeps the
    // invariant if some other caller ever reaches this handler.
    if (court.status !== "active") {
      toast.error(`${court.code} is under maintenance — end the maintenance window to take bookings.`);
      return;
    }

    if (isPastHour(date, slot.hour, now)) {
      toast.error(`${time} has already passed — pick a later hour.`);
      return;
    }

    if (selectMode) {
      if (slot.block) {
        toast.error(`${time} is blocked for maintenance — release it before selecting it.`);
        return;
      }
      toggleSelected(court, slot);
      return;
    }

    setSlotChoice({ court, slot });
  }

  function startBooking(court: CourtSnapshot, hours: string[]) {
    setSlotChoice(null);
    setBookSlot({ branchId: court.branch.id, courtId: court.id, hours });
  }

  function startBlock(court: CourtSnapshot, hours: string[]) {
    setSlotChoice(null);
    setBlockReason("");
    setBlockTarget({ courtId: court.id, code: court.code, hours });
  }

  /** Books the whole selection as one reservation. The drawer opens with the hours
   *  already ticked, so staff only fill in who it's for. */
  function bookSelection() {
    if (!selection) return;
    setBookSlot({ branchId: selection.branchId, courtId: selection.courtId, hours: selection.hours });
  }

  function blockSelection() {
    if (!selection) return;
    setBlockReason("");
    setBlockTarget({ courtId: selection.courtId, code: selection.code, hours: selection.hours });
  }

  return (
    <div>
      <RefreshBar active={refreshing} />

      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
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
                refreshing ? "text-brand-violet" : "text-muted-foreground/70"
              }`}
            >
              {refreshing ? "Updating…" : `Auto-refreshes every ${REFRESH_INTERVAL_MS / 1000}s`}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => changeDate(shiftDate(date, -1))} aria-label="Previous day">
            <ChevronLeft />
          </Button>
          <DatePicker value={date} onChange={(v) => v && changeDate(v)} />
          <Button variant="outline" size="icon" onClick={() => changeDate(shiftDate(date, 1))} aria-label="Next day">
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

      <div className="mb-6 grid grid-cols-4 gap-3.5">
        <StatCard
          label="Available Now"
          value={availableNow !== undefined ? availableNow.toString() : undefined}
          accent
        />
        <StatCard label="Total Slots Today" value={summary ? summary.totalSlotsToday.toString() : undefined} />
        <StatCard
          label="Utilization Rate"
          value={summary ? `${Math.round(summary.utilizationRate * 100)}%` : undefined}
        />
        <StatCard label="Today's Revenue" value={summary ? `$${summary.revenueToday.toFixed(0)}` : undefined} accent />
      </div>

      <SlotsToolbar
        view={view}
        onViewChange={setView}
        selectMode={selectMode}
        onToggleSelectMode={() => {
          setSelectMode((v) => {
            if (v) clearSelection();
            return !v;
          });
        }}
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
              allLabel="All games"
              icon={Trophy}
              options={gameOptions}
            />
            {filtersActive ? (
              <Button variant="ghost" onClick={clearFilters}>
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
      ) : view === "court" ? (
        <div className="space-y-5">
          {map(courtGroups, (branch) => (
            <div key={branch.id}>
              <h2 className="mb-2 text-[10px] font-bold uppercase tracking-wide text-brand-violet">{branch.name}</h2>
              <div className="grid grid-cols-3 gap-3.5">
                {map(branch.courts, (court) => (
                  <div key={court.id} className="rounded-[14px] border border-border bg-card p-3.5">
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
                      <span className="rounded-full bg-[#EDE8FB] px-2 py-[3px] text-[10px] font-bold uppercase text-brand-violet">
                        {court.courtType.name}
                      </span>
                    </div>
                    {court.status !== "active" ? (
                      <p className="mb-2 text-[11px] font-semibold uppercase text-pending-text">Under maintenance</p>
                    ) : null}
                    {court.hours.length === 0 ? (
                      <p className="text-[12px] text-muted-foreground">No hours configured for this date.</p>
                    ) : (
                      <div className="grid grid-cols-4 gap-[5px]">
                        {map(court.hours, (h) => (
                          <SlotButton
                            key={h.hour}
                            slot={h}
                            offline={court.status !== "active"}
                            past={isPastHour(date, h.hour, now)}
                            selected={isSelected(court, h)}
                            onClick={() => handleSlotClick(court, h)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <AvailabilityGrid
          courts={courts}
          date={date}
          now={now}
          onSlotClick={handleSlotClick}
          isSelected={isSelected}
        />
      )}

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
                {selection.code} · {selection.hours.length} {selection.hours.length === 1 ? "hour" : "hours"} selected
              </div>
              <div className="mt-1 truncate text-[13px] leading-tight text-muted-foreground">
                {formatHourList(selection.hours)}
              </div>
            </div>
            <div className="flex items-center gap-2.5 text-[14px]">
              <Button size="lg" className="h-11 px-5 text-[14px]" onClick={bookSelection}>
                <CalendarPlus className="size-[18px]" />
                Book together
              </Button>
              <Button size="lg" variant="outline" className="h-11 px-5 text-[14px]" onClick={blockSelection}>
                <Wrench className="size-[18px]" />
                Block
              </Button>
              <Button size="lg" variant="ghost" className="h-11 px-5 text-[14px]" onClick={clearSelection}>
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
          bookSlot ? { branchId: bookSlot.branchId, courtId: bookSlot.courtId, date, hours: bookSlot.hours } : undefined
        }
      />

      {/* Editing an existing booking is the same drawer in its edit mode — kept
          separate from the walk-in one above so neither re-seeds the other. */}
      <WalkInDrawer
        open={!!editBookingId}
        onOpenChange={(open) => !open && setEditBookingId(null)}
        onSaved={mutate}
        editBookingId={editBookingId}
      />

      <BookingDetailDialog
        bookingId={detailBookingId}
        onOpenChange={(open) => !open && setDetailBookingId(null)}
        onEdit={(id) => {
          setDetailBookingId(null);
          setEditBookingId(id);
        }}
      />

      {/* Same full-screen splash the route-level loading.tsx shows, reused for the
          client-side refetches it can't cover — changing the date or a filter reads
          as loading the page, so it should look like it. */}
      {loading ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#F5F6F8]/75 backdrop-blur-[2px]">
          <BrandLoader />
        </div>
      ) : null}

      {/* Both things you can do with a free hour, offered side by side — the square
          itself can't say which one a click meant. A blocked hour swaps the block
          option for its release. */}
      <Dialog open={!!slotChoice} onOpenChange={(open) => !open && setSlotChoice(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>{slotChoice?.slot.block ? "Slot blocked for maintenance" : "What would you like to do?"}</DialogTitle>
            <DialogDescription>
              {slotChoice
                ? `${slotChoice.court.code} · ${formatDateLabel(date)} at ${formatHour(slotChoice.slot.hour).full}`
                : ""}
              {slotChoice?.slot.block?.reason ? ` — ${slotChoice.slot.block.reason}` : ""}
            </DialogDescription>
          </DialogHeader>
          {slotChoice ? (
            <div className="grid gap-2">
              {slotChoice.slot.block ? (
                <SlotChoiceButton
                  icon={LockOpen}
                  title="Release maintenance block"
                  detail="Opens the hour back up for bookings."
                  onClick={() => {
                    const { court, slot } = slotChoice;
                    setSlotChoice(null);
                    unblock(court, slot.hour);
                  }}
                />
              ) : (
                <>
                  <SlotChoiceButton
                    icon={CalendarPlus}
                    title="Book this slot"
                    detail="Opens a walk-in booking for this court and hour."
                    onClick={() => startBooking(slotChoice.court, [slotChoice.slot.hour])}
                  />
                  <SlotChoiceButton
                    icon={Wrench}
                    title="Block slot for maintenance"
                    detail="Stops this hour taking bookings. The court stays open otherwise."
                    onClick={() => startBlock(slotChoice.court, [slotChoice.slot.hour])}
                  />
                </>
              )}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={!!blockTarget} onOpenChange={blockCloseGuard.handleOpenChange}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Block slot for maintenance</DialogTitle>
            <DialogDescription>
              {blockTarget
                ? `${blockTarget.code} · ${formatDateLabel(date)} at ${formatHourList(blockTarget.hours)}`
                : ""}{" "}
              — {blockTarget && blockTarget.hours.length > 1 ? "these hours stop" : "this hour stops"} accepting new
              bookings. It won&apos;t take the whole court offline.
            </DialogDescription>
          </DialogHeader>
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
 * obvious the board is showing a subset.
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
      items={{ [allValue]: allLabel, ...Object.fromEntries(map(options, (o) => [o.id, o.name])) }}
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

function ViewToggle({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  const options: { value: View; label: string; icon: typeof LayoutGrid }[] = [
    { value: "court", label: "Court", icon: LayoutGrid },
    { value: "branch", label: "Branch", icon: Rows3 },
  ];

  return (
    <div className="flex items-center gap-0.5 rounded-lg border border-border p-0.5">
      {map(options, (opt) => {
        const Icon = opt.icon;
        const active = view === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={active}
            className={cn(
              "flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium transition",
              active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
            )}
          >
            <Icon className="size-3.5" />
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/** Caps the slots section: what the colours mean on the left, the controls that
 *  change how the slots are shown or acted on over on the right. */
function SlotsToolbar({
  view,
  onViewChange,
  selectMode,
  onToggleSelectMode,
  filters,
  className = "",
}: {
  view: View;
  onViewChange: (view: View) => void;
  /** Multi-select: clicks gather hours instead of opening the chooser one at a time. */
  selectMode: boolean;
  onToggleSelectMode: () => void;
  /** The branch / court type / game dropdowns. They sit here rather than up by the
   *  date picker because they change which courts the board draws, same as the view
   *  and selection controls beside them. */
  filters: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-border pb-3 text-[11px] text-muted-foreground ${className}`}
    >
      <div className="min-w-[280px] flex-1">
        <div className="flex flex-wrap items-center gap-4">
          <LegendSwatch className="border border-positive-text/30 bg-positive-bg" label="Open" />
          <LegendSwatch className="border border-danger-text/30 bg-danger-bg" label="Booked" />
          <LegendSwatch className="border border-pending-text/30 bg-pending-bg" label="Maintenance" />
          <LegendSwatch className="border border-border bg-muted" label="Hour passed" />
        </div>
        <p className="mt-1.5 leading-snug">
          {selectMode ? (
            <>
              <span className="font-semibold text-brand-violet">Multi-select is on</span> — click the hours the
              customer wants (one court at a time), then book them as a single reservation. Click a selected hour
              again to drop it.
            </>
          ) : (
            <>
              Each square is one hour on that court. Click a free slot to book it or block it for maintenance, or a
              booked slot to open its booking — hours that have already passed can&apos;t be sold, but their bookings
              still open. Use{" "}
              <span className="font-semibold text-foreground">Multi-select</span> to book or block several hours at
              once.
            </>
          )}
        </p>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {filters}
        <ViewToggle view={view} onChange={onViewChange} />
        <Button variant={selectMode ? "default" : "outline"} onClick={onToggleSelectMode}>
          <ListChecks />
          Multi-select
        </Button>
      </div>
    </div>
  );
}

function LegendSwatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-3 w-3 rounded-[3px] ${className}`} />
      {label}
    </span>
  );
}

/** `value` is undefined until the snapshot lands — that renders as a skeleton
 *  rather than an em dash, which would read as a real zero-ish figure. */
function StatCard({ label, value, accent }: { label: string; value?: string; accent?: boolean }) {
  return (
    <div className="rounded-[14px] border border-border bg-card p-4">
      <div
        className={`text-[25px] ${accent ? "brand-gradient-text" : ""}`}
        style={{ fontFamily: "var(--font-display)" }}
      >
        {value ?? <Skeleton className="my-1.5 h-6 w-16" />}
      </div>
      <div className="mt-1 text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
    </div>
  );
}

/** One option in the slot chooser: a full-width target with its consequence spelled
 *  out underneath, since "Book" and "Block" are a keystroke apart in a hurry. */
function SlotChoiceButton({
  icon: Icon,
  title,
  detail,
  onClick,
}: {
  icon: typeof Wrench;
  title: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full cursor-pointer items-start gap-3 rounded-lg border border-border bg-card p-3 text-left transition hover:border-brand-violet/45 hover:bg-muted"
    >
      <Icon className="mt-[2px] size-4 shrink-0 text-brand-violet" />
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold leading-tight">{title}</span>
        <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}
