"use client";

import { useState } from "react";
import { map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { fetcher } from "@/lib/fetcher";
import { TableSkeletonRows, ListCountSkeleton } from "../../_components/table-skeleton";
import { useConfirmClose } from "../../_components/confirm-close";
import { ActorCell } from "../../_components/actor-cell";
import { SortableHead, useTableSort, type SortValue } from "../../_components/table-sort";
import { TablePagination, useTablePagination } from "../../_components/table-pagination";
import { Eye, Plus, Pencil, Clock } from "lucide-react";
import { RecordViewDialog, type ViewField } from "../../_components/record-view-dialog";
import { CourtTypeSlotsDialog } from "./court-type-slots-dialog";
import { DeletedItemsPanel } from "../../_components/deleted-items-panel";
import { ManageFilterBar } from "../../_components/manage-filter-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { dateToShortDate, hhmmTo12Hour } from "@/lib/time";

type RateRange = { min: string; max: string } | null;

/** `inherited` marks a tier where no hour sets its own rate, so it falls back to
 *  the weekday price rather than being unpriced. */
type TierRates = { fullCourt: RateRange; perPerson: RateRange; inherited: boolean };

type CourtType = {
  id: string;
  name: string;
  internalNote: string | null;
  /** Number of hours open across the day — pricing is set per hour, in the slots sheet. */
  openHours: number;
  /** Earliest and latest open hour, as "HH:MM". */
  availableHours: { from: string; to: string } | null;
  weekdayRates: TierRates;
  weekendRates: TierRates;
  holidayRates: TierRates;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
  _count: { courts: number };
};

export function CourtTypesClient() {
  const { data, isLoading, mutate } = useSWR<{ courtTypes: CourtType[] }>(
    "/api/admin/court-types",
    fetcher,
    { onError: () => toast.error("Failed to load court types.") },
  );
  const courtTypes = data?.courtTypes ?? [];
  const sort = useTableSort({ key: "id", dir: "desc" });
  const sortedCourtTypes = sort.apply(courtTypes, courtTypeSortValue);
  const pagination = useTablePagination(sortedCourtTypes);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<CourtType | null>(null);
  const [name, setName] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CourtType | null>(null);
  const [slotsTarget, setSlotsTarget] = useState<CourtType | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewTarget, setViewTarget] = useState<CourtType | null>(null);

  function openCreate() {
    setEditing(null);
    setName("");
    setInternalNote("");
    setDrawerOpen(true);
  }

  function openEdit(courtType: CourtType) {
    setEditing(courtType);
    setName(courtType.name);
    setInternalNote(courtType.internalNote ?? "");
    setDrawerOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    const url = editing ? `/api/admin/court-types/${editing.id}` : "/api/admin/court-types";
    const method = editing ? "PATCH" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, internalNote: internalNote || null }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success(editing ? "Court type updated." : "Court type created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/court-types/${deleteTarget.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("Court type deleted.");
    setDeleteTarget(null);
    mutate();
  }

  const canSave = saving || !name.trim();

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        {statusFilter === "deleted" ? null : (
          <p className="text-[13px] text-[#6B685F]">
            {isLoading ? <ListCountSkeleton /> : `${courtTypes.length} court type${courtTypes.length === 1 ? "" : "s"}`}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button onClick={openCreate} size="lg" variant="gradient" className="px-5">
            <Plus className="h-4 w-4" />
            Add Court Type
          </Button>
        </div>
      </div>

      {/* No status enum on this list — the bar carries the All/Deleted pair. */}
      <ManageFilterBar chips={[]} status={statusFilter} onStatusChange={setStatusFilter} showDeleted />

      {statusFilter === "deleted" ? (
        <DeletedItemsPanel
          apiBase="/api/admin/court-types"
          dataKey="courtTypes"
          getLabel={(ct: CourtType) => ct.name}
          getDetail={(ct: CourtType) => ct.internalNote}
          onRestored={mutate}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead sort={sort} sortKey="id" defaultDir="desc" className="w-[70px]">ID</SortableHead>
                <SortableHead sort={sort} sortKey="name">Name</SortableHead>
                <SortableHead sort={sort} sortKey="availableHours">Available Hours</SortableHead>
                <SortableHead sort={sort} sortKey="openHours" defaultDir="desc">Open Hours</SortableHead>
                <SortableHead sort={sort} sortKey="weekdayRates" defaultDir="desc">Weekday Rates</SortableHead>
                <SortableHead sort={sort} sortKey="weekendRates" defaultDir="desc">Weekend Rates</SortableHead>
                {/* Holiday tier hidden for now (2026-10-22).
                <SortableHead sort={sort} sortKey="holidayRates" defaultDir="desc">Holiday Rates</SortableHead> */}
                <SortableHead sort={sort} sortKey="courts" defaultDir="desc">Courts</SortableHead>
                <SortableHead sort={sort} sortKey="createdAt" defaultDir="desc">Created By</SortableHead>
                <SortableHead sort={sort} sortKey="updatedAt" defaultDir="desc">Updated By</SortableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? <TableSkeletonRows columns={10} /> : null}
              {map(pagination.rows, (ct) => (
                <TableRow key={ct.id} className="cursor-pointer" onClick={() => setViewTarget(ct)}>
                  <TableCell className="text-[#6B685F] tabular-nums">{ct.id}</TableCell>
                  <TableCell className="font-medium">{ct.name}</TableCell>
                  <TableCell className="whitespace-nowrap text-[#6B685F]">
                    {ct.availableHours ? (
                      `${hhmmTo12Hour(ct.availableHours.from)} – ${hhmmTo12Hour(ct.availableHours.to)}`
                    ) : (
                      <span className="text-[#8A8598]">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-[#6B685F]">
                    {ct.openHours > 0 ? `${ct.openHours} hr${ct.openHours === 1 ? "" : "s"}` : <span className="text-[#8A8598]">None open</span>}
                  </TableCell>
                  <TableCell className="text-[#6B685F]">
                    <RateCell rates={ct.weekdayRates} />
                  </TableCell>
                  <TableCell className="text-[#6B685F]">
                    <RateCell rates={ct.weekendRates} />
                  </TableCell>
                  {/* Holiday tier hidden for now (2026-10-22).
                  <TableCell className="text-[#6B685F]">
                    <RateCell rates={ct.holidayRates} />
                  </TableCell> */}
                  <TableCell className="text-[#6B685F]">{ct._count.courts}</TableCell>
                  <ActorCell name={ct.createdByName} at={ct.createdAt} />
                  <ActorCell name={ct.updatedByName} at={ct.updatedAt} />
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSlotsTarget(ct);
                      }}
                      aria-label={`Manage slot times for ${ct.name}`}
                    >
                      <Clock className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewTarget(ct);
                      }}
                      aria-label={`View ${ct.name}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={(e) => {
     e.stopPropagation();
     openEdit(ct);
   }} aria-label={`Edit ${ct.name}`}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && courtTypes.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="py-10 text-center text-[13px] text-[#8A8598]">
                    No court types yet — add the first one.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <TablePagination pagination={pagination} label="court types" />
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit Court Type" : "Add Court Type"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="space-y-1.5">
              <Label htmlFor="court-type-name" required>Name</Label>
              <Input
                id="court-type-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Large Court"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="court-type-note">Internal Note</Label>
              <Textarea
                id="court-type-note"
                value={internalNote}
                onChange={(e) => setInternalNote(e.target.value)}
                rows={2}
                placeholder="Staff-only, never shown to the customer"
              />
            </div>

            <div className="rounded-lg border border-[#E4E1DA] bg-[#FAF9F7] p-3">
              <div className="mb-1 flex items-center gap-1.5 text-[12.5px] font-bold">
                <Clock className="h-3.5 w-3.5" />
                Pricing
              </div>
              <p className="text-[11.5px] text-[#8A8598]">
                Opening hours and their rates are set per hour, so evenings can cost more than mornings.
                {editing
                  ? " Use the clock button on this court type's row to edit them."
                  : " Save this court type, then use the clock button on its row to open its hours and set rates."}
              </p>
            </div>
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={canSave} variant="gradient">
              {saving ? "Saving…" : "Save"}
            </Button>
          </SheetFooter>
          {closeGuard.confirmDialog}
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &ldquo;{deleteTarget?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget && deleteTarget._count.courts > 0
                ? `This court type is used by ${deleteTarget._count.courts} court(s) and can't be deleted until they're reassigned.`
                : "You can restore it later from Deleted Items."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} disabled={!!deleteTarget && deleteTarget._count.courts > 0}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <CourtTypeSlotsDialog
        courtType={slotsTarget}
        onOpenChange={(open) => !open && setSlotsTarget(null)}
        onSaved={mutate}
      />

      <RecordViewDialog
        open={!!viewTarget}
        onOpenChange={(open) => !open && setViewTarget(null)}
        title={viewTarget?.name ?? ""}
        subtitle="Court type"
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? courtTypeFields(viewTarget) : []}
      />
    </div>
  );
}

/** Rates differ per hour, so a range is shown when a type's open hours aren't all
 *  priced the same (e.g. "$25–$32 full court" for cheaper mornings, pricier evenings). */
function formatRange(range: RateRange) {
  if (!range) return null;
  return range.min === range.max ? `$${range.min}` : `$${range.min} – $${range.max}`;
}

/** Same as `formatRange`, but flags a tier that merely inherits the weekday price. */
function tierValue(rates: TierRates, mode: "fullCourt" | "perPerson") {
  const range = formatRange(rates[mode]);
  if (!range) return null;
  return rates.inherited ? `${range} (same as weekday)` : range;
}

function RateCell({ rates }: { rates: TierRates }) {
  const full = formatRange(rates.fullCourt);
  const perPerson = formatRange(rates.perPerson);

  if (!full && !perPerson) {
    return <span className="text-[#8A8598]">Not priced</span>;
  }
  return (
    <div className="flex flex-col gap-0.5 whitespace-nowrap">
      {full ? <span>{full} full court</span> : null}
      {perPerson ? <span>{perPerson}/person</span> : null}
      {rates.inherited ? <span className="text-[11px] text-[#8A8598]">Same as weekday</span> : null}
    </div>
  );
}

function courtTypeFields(ct: CourtType): ViewField[] {
  return [
    { label: "Name", value: ct.name },
    { label: "Courts of this type", value: ct._count.courts },
    {
      label: "Available hours",
      value: ct.availableHours
        ? `${hhmmTo12Hour(ct.availableHours.from)} – ${hhmmTo12Hour(ct.availableHours.to)}`
        : null,
      section: "Hours & Rates",
    },
    {
      label: "Open hours",
      value: ct.openHours > 0 ? `${ct.openHours} hr${ct.openHours === 1 ? "" : "s"}` : null,
      section: "Hours & Rates",
    },
    { label: "Weekday full court", value: formatRange(ct.weekdayRates.fullCourt), section: "Hours & Rates" },
    { label: "Weekday per person", value: formatRange(ct.weekdayRates.perPerson), section: "Hours & Rates" },
    { label: "Weekend full court", value: tierValue(ct.weekendRates, "fullCourt"), section: "Hours & Rates" },
    { label: "Weekend per person", value: tierValue(ct.weekendRates, "perPerson"), section: "Hours & Rates" },
    // Holiday tier hidden for now (2026-10-22).
    // { label: "Holiday full court", value: tierValue(ct.holidayRates, "fullCourt"), section: "Hours & Rates" },
    // { label: "Holiday per person", value: tierValue(ct.holidayRates, "perPerson"), section: "Hours & Rates" },
    { label: "Internal Note", value: ct.internalNote, wide: true },
    { label: "Created by", value: `${ct.createdByName ?? "—"} · ${dateToShortDate(ct.createdAt)}`, meta: true },
    { label: "Updated by", value: `${ct.updatedByName ?? "—"} · ${dateToShortDate(ct.updatedAt)}`, meta: true },
  ];
}

/** Rate columns show a range; they sort on its floor, which is what "cheapest
 *  first" means to whoever clicked. */
function rateFloor(rates: TierRates): SortValue {
  const range = rates.fullCourt ?? rates.perPerson;
  return range ? Number(range.min) : null;
}

function courtTypeSortValue(ct: CourtType, key: string): SortValue {
  switch (key) {
    case "id":
      return Number(ct.id);
    case "availableHours":
      return ct.availableHours?.from;
    case "openHours":
      return ct.openHours;
    case "weekdayRates":
      return rateFloor(ct.weekdayRates);
    case "weekendRates":
      return rateFloor(ct.weekendRates);
    // Holiday tier hidden for now (2026-10-22).
    // case "holidayRates":
    //   return rateFloor(ct.holidayRates);
    case "courts":
      return ct._count.courts;
    case "createdAt":
      return new Date(ct.createdAt);
    case "updatedAt":
      return new Date(ct.updatedAt);
    default:
      return ct.name;
  }
}
