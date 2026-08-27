"use client";

import { useState } from "react";
import { map, some } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
  SheetClose,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { fetcher } from "@/lib/fetcher";
import { dateToHHMM } from "@/lib/time";
import { SLOT_STATUSES } from "@/lib/core/court-slots";

const RATE_FIELDS = [
  { key: "weekdayFullCourtRate", tier: "Weekday", mode: "Full court" },
  { key: "weekdayPerPersonRate", tier: "Weekday", mode: "Per person" },
  { key: "weekendFullCourtRate", tier: "Weekend", mode: "Full court" },
  { key: "weekendPerPersonRate", tier: "Weekend", mode: "Per person" },
  { key: "holidayFullCourtRate", tier: "Holiday", mode: "Full court" },
  { key: "holidayPerPersonRate", tier: "Holiday", mode: "Per person" },
] as const;

type RateKey = (typeof RATE_FIELDS)[number]["key"];

type CourtTypeSlot = {
  id: string;
  hour: string;
  status: (typeof SLOT_STATUSES)[number];
} & Record<RateKey, string | null>;

type SlotRow = {
  id: string;
  hour: string;
  status: (typeof SLOT_STATUSES)[number];
} & Record<RateKey, string>;

function toRows(slots: CourtTypeSlot[]): SlotRow[] {
  return map(slots, (s) => ({
    id: s.id,
    hour: dateToHHMM(s.hour),
    status: s.status,
    weekdayFullCourtRate: s.weekdayFullCourtRate ?? "",
    weekdayPerPersonRate: s.weekdayPerPersonRate ?? "",
    weekendFullCourtRate: s.weekendFullCourtRate ?? "",
    weekendPerPersonRate: s.weekendPerPersonRate ?? "",
    holidayFullCourtRate: s.holidayFullCourtRate ?? "",
    holidayPerPersonRate: s.holidayPerPersonRate ?? "",
  }));
}

export function CourtTypeSlotsSheet({
  courtType,
  onOpenChange,
  onSaved,
}: {
  courtType: { id: string; name: string } | null;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
}) {
  const { data, isLoading, mutate } = useSWR<{ slots: CourtTypeSlot[] }>(
    courtType ? `/api/admin/court-types/${courtType.id}/slots` : null,
    fetcher,
    { onError: () => toast.error("Failed to load slot times.") },
  );

  const [rows, setRows] = useState<SlotRow[]>([]);
  const [seededId, setSeededId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Seed the editable rows once this court type's slots arrive — during render rather
  // than in an effect, both to skip a cascading render and so a background SWR
  // revalidation can't wipe out rates the user has typed but not saved yet.
  // `seededId` clears on close, so reopening always re-reads the saved values.
  if (data && courtType && seededId !== courtType.id) {
    setSeededId(courtType.id);
    setRows(toRows(data.slots));
  }

  function handleOpenChange(open: boolean) {
    if (!open) setSeededId(null);
    onOpenChange(open);
  }

  function updateRow(id: string, patch: Partial<SlotRow>) {
    setRows((prev) => map(prev, (r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  /** Copies one hour's rates across every other open hour — the common case is a
   *  handful of hours sharing a price, with only peak hours differing. */
  function copyToAllOpen(source: SlotRow) {
    setRows((prev) =>
      map(prev, (r) =>
        r.status === "open"
          ? {
              ...r,
              weekdayFullCourtRate: source.weekdayFullCourtRate,
              weekdayPerPersonRate: source.weekdayPerPersonRate,
              weekendFullCourtRate: source.weekendFullCourtRate,
              weekendPerPersonRate: source.weekendPerPersonRate,
              holidayFullCourtRate: source.holidayFullCourtRate,
              holidayPerPersonRate: source.holidayPerPersonRate,
            }
          : r,
      ),
    );
    toast.success(`Copied ${source.hour} rates to every open hour.`);
  }

  const unpriced = rows.filter(
    (r) => r.status === "open" && !r.weekdayFullCourtRate && !r.weekdayPerPersonRate,
  );

  async function handleSave() {
    if (!courtType) return;
    if (unpriced.length > 0) {
      toast.error(`Set a weekday rate for ${map(unpriced, (r) => r.hour).join(", ")}.`);
      return;
    }

    setSaving(true);
    const res = await fetch(`/api/admin/court-types/${courtType.id}/slots`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slots: map(rows, (r) => ({
          id: r.id,
          status: r.status,
          weekdayFullCourtRate: r.weekdayFullCourtRate || null,
          weekdayPerPersonRate: r.weekdayPerPersonRate || null,
          weekendFullCourtRate: r.weekendFullCourtRate || null,
          weekendPerPersonRate: r.weekendPerPersonRate || null,
          holidayFullCourtRate: r.holidayFullCourtRate || null,
          holidayPerPersonRate: r.holidayPerPersonRate || null,
        })),
      }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success("Hours and pricing updated.");
    mutate();
    onSaved?.();
    handleOpenChange(false);
  }

  return (
    <Sheet open={!!courtType} onOpenChange={handleOpenChange}>
      <SheetContent className="sm:max-w-[760px]">
        <SheetHeader>
          <SheetTitle>{courtType ? `${courtType.name} — Hours & Pricing` : "Hours & Pricing"}</SheetTitle>
        </SheetHeader>
        <div className="max-h-[70vh] overflow-y-auto px-4">
          <p className="mb-3 text-[11.5px] text-[#8A8598]">
            Open the hours this court type runs and price each one. Every open hour needs a weekday
            full-court or per-person rate; weekend and holiday fall back to the weekday rate when blank.
          </p>

          <div className="space-y-2">
            {isLoading
              ? map([0, 1, 2, 3, 4, 5], (i) => (
                  <div key={i} className="rounded-lg border border-[#E4E1DA] bg-white p-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <Skeleton className="h-5 w-9 rounded-full" />
                        <Skeleton className="h-3.5 w-12" />
                      </div>
                      <Skeleton className="h-7 w-28" />
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-3">
                      {map([0, 1, 2], (c) => (
                        <div key={c} className="space-y-1.5">
                          <Skeleton className="h-3 w-16" />
                          <Skeleton className="h-8 w-full" />
                          <Skeleton className="h-8 w-full" />
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              : null}
            {map(rows, (r) => {
              const open = r.status === "open";
              const missingRate = open && !r.weekdayFullCourtRate && !r.weekdayPerPersonRate;
              return (
                <div
                  key={r.id}
                  className={`rounded-lg border bg-white p-3 ${missingRate ? "border-danger-text" : "border-[#E4E1DA]"}`}
                >
                  <div className="flex items-center justify-between">
                    <Label className="flex items-center gap-2.5">
                      <Switch
                        checked={open}
                        onCheckedChange={(checked) => updateRow(r.id, { status: checked ? "open" : "closed" })}
                      />
                      <span className="text-[12.5px] font-semibold">{r.hour}</span>
                      {!open ? <span className="text-[11px] text-[#8A8598]">Closed</span> : null}
                    </Label>
                    {open ? (
                      <Button type="button" variant="outline" size="sm" onClick={() => copyToAllOpen(r)}>
                        Copy to all open
                      </Button>
                    ) : null}
                  </div>

                  {open ? (
                    <div className="mt-3 grid grid-cols-3 gap-3">
                      {map(["Weekday", "Weekend", "Holiday"], (tier) => (
                        <div key={tier} className="space-y-1.5">
                          <div className="text-[11px] font-bold uppercase tracking-wide text-[#8A8598]">
                            {tier}
                          </div>
                          {map(
                            RATE_FIELDS.filter((f) => f.tier === tier),
                            (f) => (
                              <Input
                                key={f.key}
                                type="number"
                                min="0"
                                step="0.01"
                                value={r[f.key]}
                                onChange={(e) => updateRow(r.id, { [f.key]: e.target.value } as Partial<SlotRow>)}
                                placeholder={f.mode}
                                aria-label={`${r.hour} ${tier} ${f.mode} rate`}
                                className="h-8 text-[12px]"
                              />
                            ),
                          )}
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {missingRate ? (
                    <p className="mt-2 text-[11px] text-danger-text">
                      Needs a weekday full-court or per-person rate.
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
        <SheetFooter>
          <Button
            onClick={handleSave}
            disabled={saving || isLoading || some(rows, (r) => r.status === "open" && !r.weekdayFullCourtRate && !r.weekdayPerPersonRate)}
            variant="gradient"
          >
            {saving ? "Saving…" : "Save"}
          </Button>
          <SheetClose render={<Button variant="outline" />}>Cancel</SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
