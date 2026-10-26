"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CalendarPlus, LockOpen, Wrench, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDurationMinutes, formatHourRanges, halfHoursFromStart } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useConfirmClose } from "../../../_components/confirm-close";
import { formatHour } from "../../../live-courts/shared";

/** Slots staff have picked on one court: an open one waiting for Book or Block, or
 *  maintenance ones waiting for Release. Never mixed — no action applies to both. */
export type SlotSelection = {
  courtId: string;
  code: string;
  kind: "open" | "blocked";
  hours: string[];
};

/** Same lengths the Live Courts board offers for a maintenance block. */
const BLOCK_DURATIONS_MINUTES = [60, 90, 120, 150, 180] as const;

/**
 * The bar that rides above the board once a slot is picked — the same one Live
 * Courts shows: what's selected, then Book (opens the walk-in drawer) / Block
 * (maintenance) for an open slot, or Release block for maintenance ones; and Clear.
 */
export function SelectionBar({
  selection,
  releasing,
  onBook,
  onBlock,
  onRelease,
  onClear,
}: {
  selection: SlotSelection;
  releasing: boolean;
  onBook: () => void;
  onBlock: () => void;
  onRelease: () => void;
  onClear: () => void;
}) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4">
      <div className="pointer-events-auto flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl border border-border bg-card px-6 py-4 shadow-[0_16px_44px_-14px_rgba(0,0,0,0.4)]">
        <div className="min-w-0">
          <div className="text-[16px] leading-tight font-bold">
            {selection.code} · {formatDurationMinutes(selection.hours.length * 30)}{" "}
            {selection.kind === "blocked" ? "blocked" : "selected"}
          </div>
          <div className="mt-1 truncate text-[13px] leading-tight text-muted-foreground">
            {formatHourRanges(selection.hours)}
          </div>
        </div>
        <div className="flex items-center gap-2.5 text-[14px]">
          {selection.kind === "blocked" ? (
            <Button size="lg" className="h-11 px-5 text-[14px]" disabled={releasing} onClick={onRelease}>
              <LockOpen className="size-[18px]" />
              {releasing ? "Releasing…" : "Release block"}
            </Button>
          ) : (
            <>
              <Button size="lg" className="h-11 px-5 text-[14px]" onClick={onBook}>
                <CalendarPlus className="size-[18px]" />
                Book
              </Button>
              <Button size="lg" variant="outline" className="h-11 px-5 text-[14px]" onClick={onBlock}>
                <Wrench className="size-[18px]" />
                Block
              </Button>
            </>
          )}
          <Button size="lg" variant="ghost" className="h-11 px-5 text-[14px]" onClick={onClear}>
            <X className="size-[18px]" />
            Clear
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Blocks a run of half hours on one court for maintenance, starting at the picked
 * slot. Mounted only while open, so every visit starts fresh. One POST per half
 * hour (the endpoint takes a single slot), in series, so a failure part-way says
 * which hour stopped it and leaves the earlier ones blocked — as on Live Courts.
 */
export function BlockSlotDialog({
  selection,
  date,
  dateLabel,
  onClose,
  onBlocked,
}: {
  selection: SlotSelection;
  date: string;
  dateLabel: string;
  onClose: () => void;
  onBlocked: () => void;
}) {
  // Starts at whatever the picked cell spans (30 or 60 minutes).
  const [duration, setDuration] = useState(selection.hours.length * 30);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const closeGuard = useConfirmClose(onClose);
  const hours = halfHoursFromStart(selection.hours[0], duration);

  async function submit() {
    setSaving(true);
    const failures: string[] = [];
    for (const hour of hours) {
      const res = await fetch("/api/admin/court-slot-blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courtId: selection.courtId,
          slotDate: date,
          hour,
          reason: reason.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        failures.push(`${formatHour(hour).full}${body?.error ? ` (${body.error})` : ""}`);
      }
    }
    setSaving(false);

    const blocked = hours.length - failures.length;
    if (failures.length) toast.error(`Couldn't block ${failures.join(", ")}.`);
    if (blocked > 0) {
      toast.success(
        blocked === 1
          ? `${selection.code} at ${formatHour(hours[0]).full} blocked for maintenance.`
          : `${formatDurationMinutes(blocked * 30)} on ${selection.code} blocked for maintenance.`,
      );
      onBlocked();
    }
    // A total failure keeps the dialog open, so the reason staff typed survives.
  }

  return (
    <Dialog open onOpenChange={closeGuard.handleOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Block slot for maintenance</DialogTitle>
          <DialogDescription>
            {selection.code} · {dateLabel} at {formatHourRanges(hours)} — this window stops accepting new
            bookings. It won&apos;t take the whole court offline.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label>Duration</Label>
          <div className="flex flex-wrap gap-1.5">
            {BLOCK_DURATIONS_MINUTES.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDuration(d)}
                className={cn(
                  "min-h-8 rounded-md border px-2.5 text-[12px] font-semibold",
                  duration === d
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
          <Label htmlFor="panel-block-reason">Reason (optional)</Label>
          <Input
            id="panel-block-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Net replacement"
            maxLength={255}
          />
        </div>
        <DialogFooter>
          <Button onClick={submit} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>

        {closeGuard.confirmDialog}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Releases every half hour in a maintenance selection, one DELETE each — the
 * endpoint takes a single slot — in series, toasting what was released and which
 * hours failed. Same shape as Live Courts' release.
 */
export async function releaseBlocks(selection: SlotSelection, date: string) {
  const failures: string[] = [];
  for (const hour of selection.hours) {
    const params = new URLSearchParams({ courtId: selection.courtId, slotDate: date, hour });
    const res = await fetch(`/api/admin/court-slot-blocks?${params.toString()}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      failures.push(`${formatHour(hour).full}${body?.error ? ` (${body.error})` : ""}`);
    }
  }
  const released = selection.hours.length - failures.length;
  if (failures.length) toast.error(`Couldn't release ${failures.join(", ")}.`);
  if (released > 0) {
    toast.success(
      released === 1
        ? `${selection.code} at ${formatHour(selection.hours[0]).full} is open again.`
        : `${formatDurationMinutes(released * 30)} on ${selection.code} are open again.`,
    );
  }
}
