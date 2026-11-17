"use client";

import { useState } from "react";
import { map, some } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { fetcher } from "@/lib/fetcher";
import { dateToHHMM } from "@/lib/time";
import { SLOT_STATUSES } from "@/lib/core/court-slots";
import { useConfirmClose } from "../../_components/confirm-close";

const RATE_FIELDS = [
  { key: "weekdayFullCourtRate", tier: "Weekday", mode: "Full court" },
  { key: "weekdayPerPersonRate", tier: "Weekday", mode: "Per person" },
  { key: "weekendFullCourtRate", tier: "Weekend", mode: "Full court" },
  { key: "weekendPerPersonRate", tier: "Weekend", mode: "Per person" },
  // Holiday tier hidden for now (2026-10-22).
  // { key: "holidayFullCourtRate", tier: "Holiday", mode: "Full court" },
  // { key: "holidayPerPersonRate", tier: "Holiday", mode: "Per person" },
] as const;

const TIERS = ["Weekday", "Weekend" /* , "Holiday" */] as const;

/** Holiday rates are off the grid but still carried in row state and sent
 *  back on save, so saving doesn't wipe the stored holiday rates. */
type RateKey = (typeof RATE_FIELDS)[number]["key"] | "holidayFullCourtRate" | "holidayPerPersonRate";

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

function isUnpriced(r: SlotRow) {
  return r.status === "open" && !r.weekdayFullCourtRate && !r.weekdayPerPersonRate;
}

export function CourtTypeSlotsDialog({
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
  const closeGuard = useConfirmClose(() => handleOpenChange(false));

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

  const unpriced = rows.filter(isUnpriced);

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
    <Dialog open={!!courtType} onOpenChange={closeGuard.handleOpenChange}>
      <DialogContent className="sm:max-w-[920px]">
        <DialogHeader>
          <DialogTitle>{courtType ? `${courtType.name} — Hours & Pricing` : "Hours & Pricing"}</DialogTitle>
          <DialogDescription>
            Open the hours this court type runs and price each one. Every open hour needs a weekday full-court or
            per-person rate; weekend falls back to the weekday rate when blank.
          </DialogDescription>
        </DialogHeader>

        {/* Four rate columns don't compress: below ~820px the dialog is capped by the
            viewport, so the table scrolls sideways rather than squeezing the inputs
            down to unreadable stubs. */}
        <div className="max-h-[60vh] overflow-auto rounded-lg border border-[#E4E1DA]">
          <table className="w-full min-w-[820px] border-collapse text-[12px]">
            {/* Sticky so the tier grouping stays readable through 24 rows of scrolling. */}
            <thead className="sticky top-0 z-10 bg-muted">
              <tr>
                <th rowSpan={2} className="w-[70px] border-b border-[#E4E1DA] px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-[#8A8598]">
                  Hour
                </th>
                <th rowSpan={2} className="w-[64px] border-b border-[#E4E1DA] px-2 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-[#8A8598]">
                  Open
                </th>
                {map(TIERS, (tier) => (
                  <th
                    key={tier}
                    colSpan={2}
                    className="border-b border-l border-[#E4E1DA] px-2 py-1.5 text-center text-[11px] font-bold uppercase tracking-wide text-[#8A8598]"
                  >
                    {tier}
                  </th>
                ))}
              </tr>
              <tr>
                {map(RATE_FIELDS, (f, i) => (
                  <th
                    key={f.key}
                    className={`border-b border-[#E4E1DA] px-2 pb-1.5 text-center text-[10px] font-semibold text-[#8A8598] ${
                      i % 2 === 0 ? "border-l" : ""
                    }`}
                  >
                    {f.mode}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {isLoading
                ? map([0, 1, 2, 3, 4, 5], (i) => (
                    <tr key={i} className="border-b border-[#E4E1DA] last:border-b-0">
                      <td className="px-3 py-2">
                        <Skeleton className="h-3.5 w-10" />
                      </td>
                      <td className="px-2 py-2">
                        <Skeleton className="h-5 w-9 rounded-full" />
                      </td>
                      {map(RATE_FIELDS, (f) => (
                        <td key={f.key} className="px-2 py-2">
                          <Skeleton className="h-8 w-full" />
                        </td>
                      ))}
                    </tr>
                  ))
                : null}

              {map(rows, (r) => {
                const open = r.status === "open";
                const missingRate = isUnpriced(r);
                return (
                  <tr
                    key={r.id}
                    className={`border-b border-[#E4E1DA] last:border-b-0 ${
                      missingRate ? "bg-danger-text/5" : open ? "" : "bg-muted/40"
                    }`}
                  >
                    <td className="px-3 py-1.5 font-semibold">{r.hour}</td>
                    <td className="px-2 py-1.5">
                      <Switch
                        checked={open}
                        aria-label={`${r.hour} open`}
                        onCheckedChange={(checked) => updateRow(r.id, { status: checked ? "open" : "closed" })}
                      />
                    </td>
                    {open ? (
                      map(RATE_FIELDS, (f, i) => (
                        <td key={f.key} className={`px-2 py-1.5 ${i % 2 === 0 ? "border-l border-[#E4E1DA]" : ""}`}>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            value={r[f.key]}
                            onChange={(e) => updateRow(r.id, { [f.key]: e.target.value } as Partial<SlotRow>)}
                            placeholder={f.mode}
                            aria-label={`${r.hour} ${f.tier} ${f.mode} rate`}
                            aria-invalid={missingRate && f.tier === "Weekday"}
                            className={`h-8 text-[12px] ${
                              missingRate && f.tier === "Weekday" ? "border-danger-text" : ""
                            }`}
                          />
                        </td>
                      ))
                    ) : (
                      <td colSpan={RATE_FIELDS.length} className="border-l border-[#E4E1DA] px-3 py-1.5 text-[11.5px] text-[#8A8598]">
                        Closed — no pricing
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Replaces the per-row warnings the stacked layout used to carry — a table
            row has no spare space for one, and the hours are named here instead. */}
        {unpriced.length > 0 ? (
          <p className="text-[11.5px] text-danger-text">
            Needs a weekday full-court or per-person rate: {map(unpriced, (r) => r.hour).join(", ")}.
          </p>
        ) : null}

        <DialogFooter>
          <Button
            onClick={handleSave}
            disabled={saving || isLoading || some(rows, isUnpriced)}
            variant="gradient"
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>

        {closeGuard.confirmDialog}
      </DialogContent>
    </Dialog>
  );
}
