"use client";

import { useMemo, useState } from "react";
import { map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, LayoutGrid, Rows3, Wrench } from "lucide-react";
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
import { WalkInDrawer } from "../_components/walkin-drawer";
import { useConfirmClose } from "../_components/confirm-close";
import { AvailabilityGrid } from "./availability-grid";
import {
  type Branch,
  type CourtSnapshot,
  type SlotHour,
  type Snapshot,
  SlotButton,
  formatHour,
  groupByBranch,
} from "./shared";

const ALL_BRANCHES = "__all__";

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

export function LiveCourtsClient() {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState(ALL_BRANCHES);
  const [view, setView] = useState<View>("court");
  const [blockMode, setBlockMode] = useState(false);
  const [bookSlot, setBookSlot] = useState<{ branchId: string; courtId: string; hour: string } | null>(null);
  const [blockTarget, setBlockTarget] = useState<{ courtId: string; code: string; hour: string } | null>(null);
  const [blockReason, setBlockReason] = useState("");
  const blockCloseGuard = useConfirmClose(() => setBlockTarget(null));
  const [saving, setSaving] = useState(false);

  const { data: branchData } = useSWR<{ branches: Branch[] }>("/api/admin/branches", fetcher);
  const branches = branchData?.branches ?? [];

  const query = new URLSearchParams({ date, ...(branchId !== ALL_BRANCHES ? { branchId } : {}) });
  const snapshotKey = `/api/admin/live-courts?${query.toString()}`;
  // `keepPreviousData` leaves the previous day's board on screen while the next one
  // loads, so tracking which key the visible data actually came from is the only way
  // to tell the user their date/branch change is still in flight.
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const { data, isLoading, mutate } = useSWR<Snapshot>(snapshotKey, fetcher, {
    refreshInterval: 8000,
    keepPreviousData: true,
    onSuccess: (_data, key) => setLoadedKey(key),
    onError: () => toast.error("Connection lost, retrying…"),
  });
  const showingStale = loadedKey !== null && loadedKey !== snapshotKey;

  const courts = useMemo(() => data?.courts ?? [], [data]);
  const courtGroups = useMemo(() => groupByBranch(courts), [courts]);
  const summary = data?.summary;
  const availableNow = summary?.availableSlotsToday;

  async function submitBlock() {
    if (!blockTarget) return;
    setSaving(true);
    const res = await fetch("/api/admin/court-slot-blocks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        courtId: blockTarget.courtId,
        slotDate: date,
        hour: blockTarget.hour,
        reason: blockReason.trim() || undefined,
      }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => null);
      toast.error(body?.error ?? "Failed to block slot.");
      return;
    }
    toast.success(`${blockTarget.code} at ${formatHour(blockTarget.hour).full} blocked for maintenance.`);
    setBlockTarget(null);
    setBlockReason("");
    mutate();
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

  function handleSlotClick(court: CourtSnapshot, slot: SlotHour) {
    const time = formatHour(slot.hour).full;

    // The slot buttons already render inert for an offline court; this keeps the
    // invariant if some other caller ever reaches this handler.
    if (court.status !== "active") {
      toast.error(`${court.code} is under maintenance — end the maintenance window to take bookings.`);
      return;
    }

    if (blockMode) {
      if (slot.booking) {
        toast.error(`${time} is booked by ${slot.booking.customerName} — cancel the booking first.`);
        return;
      }
      if (slot.block) {
        unblock(court, slot.hour);
        return;
      }
      setBlockReason("");
      setBlockTarget({ courtId: court.id, code: court.code, hour: slot.hour });
      return;
    }

    if (slot.booking) {
      toast.info(`${time} — booked by ${slot.booking.customerName} (${slot.booking.no})`);
      return;
    }
    if (slot.block) {
      toast.info(`${time} — blocked for maintenance${slot.block.reason ? `: ${slot.block.reason}` : ""}`);
      return;
    }
    setBookSlot({ branchId: court.branch.id, courtId: court.id, hour: slot.hour });
  }

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
            Live Courts
          </h1>
          {/* Just the date — what a click does is spelled out by the legend hint
              that sits directly above the slots. */}
          <p className="mt-1 text-[12.5px] text-muted-foreground">{formatDateLabel(date)}</p>
          {showingStale ? (
            <p className="mt-1 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <span className="size-2.5 animate-spin rounded-full border border-current border-t-transparent" />
              Loading {formatDateLabel(date)}…
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => setDate(shiftDate(date, -1))} aria-label="Previous day">
            <ChevronLeft />
          </Button>
          <DatePicker value={date} onChange={(v) => v && setDate(v)} />
          <Button variant="outline" size="icon" onClick={() => setDate(shiftDate(date, 1))} aria-label="Next day">
            <ChevronRight />
          </Button>
          <Select
            value={branchId}
            onValueChange={(v) => v && setBranchId(v)}
            items={{ [ALL_BRANCHES]: "All branches", ...Object.fromEntries(map(branches, (b) => [b.id, b.name])) }}
          >
            <SelectTrigger className="w-[170px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_BRANCHES}>All branches</SelectItem>
              {map(branches, (b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
        blockMode={blockMode}
        onToggleBlockMode={() => setBlockMode((v) => !v)}
        className="mb-3.5"
      />

      {isLoading && courts.length === 0 ? (
        view === "court" ? (
          <div className="grid grid-cols-3 gap-3.5">
            {map([0, 1, 2], (i) => (
              <div key={i} className="h-40 animate-pulse rounded-[14px] border border-border bg-card" />
            ))}
          </div>
        ) : (
          <div className="h-80 animate-pulse rounded-[14px] border border-border bg-card" />
        )
      ) : courts.length === 0 ? (
        <div className="rounded-[14px] border border-dashed border-border bg-card p-10 text-center text-[13px] text-muted-foreground">
          No courts configured yet — add one under Settings → Courts.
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
                      {/* The branch heading above carries the venue, so the card
                          only needs the court code. */}
                      <div className="text-[13px] font-bold uppercase">{court.code}</div>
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
                            disabled={court.status !== "active"}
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
        <AvailabilityGrid courts={courts} onSlotClick={handleSlotClick} />
      )}

      <WalkInDrawer
        open={!!bookSlot}
        onOpenChange={(open) => !open && setBookSlot(null)}
        onCreated={mutate}
        prefill={
          bookSlot ? { branchId: bookSlot.branchId, courtId: bookSlot.courtId, date, hour: bookSlot.hour } : undefined
        }
      />

      <Dialog open={!!blockTarget} onOpenChange={blockCloseGuard.handleOpenChange}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Block slot for maintenance</DialogTitle>
            <DialogDescription>
              {blockTarget ? `${blockTarget.code} · ${formatDateLabel(date)} at ${formatHour(blockTarget.hour).full}` : ""}{" "}
              — this hour stops accepting new bookings. It won&apos;t take the whole court offline.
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
  blockMode,
  onToggleBlockMode,
  className = "",
}: {
  view: View;
  onViewChange: (view: View) => void;
  blockMode: boolean;
  onToggleBlockMode: () => void;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-border pb-3 text-[11px] text-muted-foreground ${className}`}
    >
      <div className="min-w-[280px] flex-1">
        <div className="flex flex-wrap items-center gap-4">
          <LegendSwatch className="bg-court-green" label="Booked" />
          <LegendSwatch className="border border-border bg-muted" label="Open" />
          <LegendSwatch className="bg-pending-bg" label="Blocked for maintenance" />
        </div>
        <p className="mt-1.5 leading-snug">
          {blockMode ? (
            <>
              <span className="font-semibold text-pending-text">Block mode is on</span> — click an open slot to block
              it for maintenance, or a blocked slot to release it. Booked slots have to be cancelled first.
            </>
          ) : (
            <>
              Each square is one hour on that court. Click an open slot to start a walk-in booking, or a booked slot
              to see who reserved it. Use <span className="font-semibold text-foreground">Block mode</span> to take
              slots offline for maintenance.
            </>
          )}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <ViewToggle view={view} onChange={onViewChange} />
        <Button variant={blockMode ? "default" : "outline"} onClick={onToggleBlockMode}>
          <Wrench />
          Block mode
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
