"use client";

import { useState } from "react";
import { filter, map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Eye, Plus, TriangleAlert, Power } from "lucide-react";
import { RecordViewDialog, type ViewField, type ViewStatus } from "../../_components/record-view-dialog";
import { useConfirmClose } from "../../_components/confirm-close";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { Skeleton } from "@/components/ui/skeleton";
import { fetcher } from "@/lib/fetcher";
import { TableSkeletonRows, ListCountSkeleton } from "../../_components/table-skeleton";
import { ManageFilterBar, chipCounts, matchesQuery } from "../../_components/manage-filter-bar";
import { InternalNoteField } from "../../_components/internal-note-field";
import { SortableHead, useTableSort, type SortValue } from "../../_components/table-sort";
import { TablePagination, useTablePagination } from "../../_components/table-pagination";

type Court = { id: string; code: string; branch: { id: string; name: string } };

type MaintenanceWindow = {
  id: string;
  reason: string;
  startsAt: string;
  endsAt: string | null;
  existingBookingsPolicy: "block_new_only" | "flag_for_review" | "cancel";
  internalNote: string | null;
  resolvedAt: string | null;
  court: { id: string; code: string; branch: { name: string } };
};

const POLICIES = [
  {
    value: "block_new_only" as const,
    label: "Block New Bookings Only",
    description: "Stop new bookings on this court. Existing bookings inside the window are left as-is.",
  },
  {
    value: "flag_for_review" as const,
    label: "Flag Existing Bookings for Review",
    description: "Block new bookings and add a staff-only note to every existing booking in the window.",
  },
  {
    value: "cancel" as const,
    label: "Cancel Existing Bookings",
    description: "Block new bookings and cancel every existing booking in the window. Refund manually.",
  },
];

const POLICY_LABELS: Record<MaintenanceWindow["existingBookingsPolicy"], string> = {
  block_new_only: "Block new only",
  flag_for_review: "Flag for review",
  cancel: "Cancel existing",
};

function toDateInputValue(iso: string) {
  return iso.slice(0, 10);
}

const STATUS_CHIPS = [
  { value: "active", label: "Active" },
  { value: "ended", label: "Ended" },
];

function isWindowActive(w: MaintenanceWindow) {
  if (w.resolvedAt) return false;
  if (!w.endsAt) return true;
  return toDateInputValue(w.endsAt) >= new Date().toISOString().slice(0, 10);
}

const EMPTY_FORM = {
  courtId: "",
  reason: "",
  startsAt: new Date().toISOString().slice(0, 10),
  endsAt: "",
  existingBookingsPolicy: "block_new_only" as MaintenanceWindow["existingBookingsPolicy"],
  internalNote: "",
};

export function MaintenanceClient() {
  const { data, isLoading, mutate } = useSWR<{ windows: MaintenanceWindow[] }>("/api/admin/court-maintenance", fetcher, {
    onError: () => toast.error("Failed to load maintenance windows."),
  });
  const { data: courtData, isLoading: courtsLoading } = useSWR<{ courts: Court[] }>("/api/admin/courts", fetcher);
  const allWindows = data?.windows ?? [];
  const courts = courtData?.courts ?? [];

  // A window has no status column of its own — "active" is whatever hasn't been
  // resolved or run past its end date, which is exactly what isWindowActive decides.
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const matchesChip = (w: MaintenanceWindow, chip: string) =>
    chip === "all" || (chip === "active") === isWindowActive(w);
  const searched = filter(allWindows, (w) =>
    matchesQuery(search, w.court.code, w.court.branch.name, w.reason),
  );
  const windows = filter(searched, (w) => matchesChip(w, statusFilter));
  const counts = chipCounts(searched, STATUS_CHIPS, matchesChip);
  const filtered = statusFilter !== "all" || search.trim() !== "";
  const sort = useTableSort({ key: "startsAt", dir: "desc" });
  const sortedWindows = sort.apply(windows, windowSortValue);
  const pagination = useTablePagination(sortedWindows);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [endTarget, setEndTarget] = useState<MaintenanceWindow | null>(null);
  const [ending, setEnding] = useState(false);
  const [viewTarget, setViewTarget] = useState<MaintenanceWindow | null>(null);

  // Affected-booking count for the chosen court/window. Without an explicit
  // loading row the warning banner just pops in late, so the policy choice gets
  // made against a screen that looks like "no bookings affected".
  const { data: preview, isLoading: previewLoading } = useSWR<{ count: number }>(
    form.courtId && form.startsAt
      ? `/api/admin/court-maintenance/preview?courtId=${form.courtId}&startsAt=${form.startsAt}${form.endsAt ? `&endsAt=${form.endsAt}` : ""}`
      : null,
    fetcher,
  );

  function openCreate() {
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    const res = await fetch("/api/admin/court-maintenance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, endsAt: form.endsAt || null, internalNote: form.internalNote || null }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to create maintenance window.");
      return;
    }

    toast.success("Court taken offline for maintenance.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleEnd() {
    if (!endTarget) return;
    setEnding(true);
    const res = await fetch(`/api/admin/court-maintenance/${endTarget.id}`, { method: "PATCH" });
    setEnding(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to end maintenance window.");
      setEndTarget(null);
      return;
    }

    toast.success("Maintenance window ended — court is active again.");
    setEndTarget(null);
    mutate();
  }

  const canSave = form.courtId && form.reason.trim() && form.startsAt;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-[13px] text-[#6B685F]">
          {isLoading ? (
            <ListCountSkeleton />
          ) : filtered ? (
            `${windows.length} of ${allWindows.length} maintenance windows`
          ) : (
            `${windows.length} maintenance window${windows.length === 1 ? "" : "s"}`
          )}
        </p>
        <Button
          onClick={openCreate}
          size="lg"
          disabled={courtsLoading || courts.length === 0}
          variant="gradient"
          className="px-5"
        >
          <Plus className="h-4 w-4" />
          Take Court Offline
        </Button>
      </div>

      <ManageFilterBar
        chips={STATUS_CHIPS}
        status={statusFilter}
        onStatusChange={setStatusFilter}
        counts={counts}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search court, reason…"
        meta="Sorted by newest"
      />

      <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <SortableHead sort={sort} sortKey="id" defaultDir="desc" className="w-[70px]">ID</SortableHead>
              <SortableHead sort={sort} sortKey="court">Court</SortableHead>
              <SortableHead sort={sort} sortKey="reason">Reason</SortableHead>
              <SortableHead sort={sort} sortKey="startsAt" defaultDir="desc">Window</SortableHead>
              <SortableHead sort={sort} sortKey="policy">Policy</SortableHead>
              <SortableHead sort={sort} sortKey="status">Status</SortableHead>
              <TableHead className="w-[100px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={7} /> : null}
            {map(pagination.rows, (w) => {
              const active = isWindowActive(w);
              return (
                <TableRow key={w.id} className="cursor-pointer" onClick={() => setViewTarget(w)}>
                  <TableCell className="text-[#6B685F] tabular-nums">{w.id}</TableCell>
                  <TableCell className="font-medium">
                    {w.court.branch.name} — {w.court.code}
                  </TableCell>
                  <TableCell className="text-[#6B685F]">{w.reason}</TableCell>
                  <TableCell className="text-[#6B685F]">
                    {toDateInputValue(w.startsAt)} {w.endsAt ? `– ${toDateInputValue(w.endsAt)}` : "– open-ended"}
                  </TableCell>
                  <TableCell className="text-[#6B685F]">{POLICY_LABELS[w.existingBookingsPolicy]}</TableCell>
                  <TableCell>
                    {active ? (
                      <Badge className="bg-[#FCEFD8] text-[#B5731B] hover:bg-[#FCEFD8]">Active</Badge>
                    ) : (
                      <Badge variant="secondary">Ended</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewTarget(w);
                      }}
                      aria-label={`View ${w.court.code} maintenance`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    {active ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEndTarget(w);
                        }}
                        aria-label={`End maintenance on ${w.court.code}`}
                      >
                        <Power className="h-4 w-4" />
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
            {!isLoading && windows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-[13px] text-[#8A8598]">
                  {filtered
                    ? "No maintenance windows match these filters."
                    : "No maintenance windows — every court is active."}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        <TablePagination pagination={pagination} label="windows" />
      </div>

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Take Court Offline</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="space-y-1.5">
              <Label required>Court</Label>
              <Select
                value={form.courtId}
                onValueChange={(v) => v && setForm({ ...form, courtId: v })}
                items={Object.fromEntries(map(courts, (c) => [c.id, `${c.branch.name} — ${c.code}`]))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select a court" />
                </SelectTrigger>
                <SelectContent>
                  {map(courts, (c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.branch.name} — {c.code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="maint-reason" required>Reason</Label>
              <Textarea
                id="maint-reason"
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                rows={2}
                placeholder="Net & flooring repair"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label required>Starts</Label>
                <DatePicker value={form.startsAt} onChange={(startsAt) => setForm({ ...form, startsAt })} className="w-full" />
              </div>
              <div className="space-y-1.5">
                <Label>Ends (optional)</Label>
                <DatePicker
                  value={form.endsAt}
                  onChange={(endsAt) => setForm({ ...form, endsAt })}
                  placeholder="Open-ended"
                  className="w-full"
                />
              </div>
            </div>

            {previewLoading ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-[#E4E1DA] p-3">
                <Skeleton className="mt-0.5 h-4 w-4 shrink-0 rounded" />
                <div className="space-y-1.5">
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-3 w-64" />
                </div>
              </div>
            ) : preview && preview.count > 0 ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-[#F0D9AE] bg-[#FFFBF0] p-3">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#B5731B]" />
                <div>
                  <div className="text-[13px] font-bold text-[#8A6A2C]">
                    {preview.count} booking{preview.count === 1 ? "" : "s"}
                  </div>
                  <p className="text-[12px] text-[#8A6A2C]">are scheduled on this court during the maintenance window.</p>
                </div>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label>How should affected bookings be handled?</Label>
              <div className="space-y-2">
                {map(POLICIES, (p) => {
                  const selected = form.existingBookingsPolicy === p.value;
                  return (
                    <label
                      key={p.value}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors ${
                        selected ? "border-[#1E3FBF] bg-[#F3F5FF]" : "border-[#E4E1DA] hover:bg-[#F5F6F8]"
                      }`}
                    >
                      <input
                        type="radio"
                        name="maint-policy"
                        className="mt-0.5 accent-[#1E3FBF]"
                        checked={selected}
                        onChange={() => setForm({ ...form, existingBookingsPolicy: p.value })}
                      />
                      <span>
                        <span className="block text-[13px] font-bold">{p.label}</span>
                        <span className="mt-0.5 block text-[12px] text-[#6B685F]">{p.description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {form.existingBookingsPolicy === "cancel" && preview && preview.count > 0 ? (
              <div className="rounded-lg border border-[#F6C6BE] bg-[#FBEAE7] p-3 text-[12px] text-[#C0392B]">
                This cancels {preview.count} live booking{preview.count === 1 ? "" : "s"} and can&apos;t be undone.
              </div>
            ) : null}
            <InternalNoteField
              id="maintenance-internal-note"
              value={form.internalNote}
              onChange={(internalNote) => setForm({ ...form, internalNote })}
            />
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={saving || previewLoading || !canSave} variant="gradient">
              {saving ? "Saving…" : "Save"}
            </Button>
          </SheetFooter>
          {closeGuard.confirmDialog}
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!endTarget} onOpenChange={(open) => !open && setEndTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>End maintenance on &ldquo;{endTarget?.court.code}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>The court becomes active again immediately.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={ending}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleEnd} disabled={ending}>
              End Maintenance
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <RecordViewDialog
        open={!!viewTarget}
        onOpenChange={(open) => !open && setViewTarget(null)}
        title={viewTarget ? `${viewTarget.court.branch.name} — ${viewTarget.court.code}` : ""}
        subtitle="Maintenance window"
        status={viewTarget ? maintenanceStatus(viewTarget) : null}
        fields={viewTarget ? maintenanceFields(viewTarget) : []}
      />
    </div>
  );
}

function maintenanceFields(w: MaintenanceWindow): ViewField[] {
  return [
    { label: "Court", value: `${w.court.branch.name} — ${w.court.code}` },
    { label: "Existing bookings", value: POLICY_LABELS[w.existingBookingsPolicy] },
    { label: "Starts", value: toDateInputValue(w.startsAt), section: "Window" },
    { label: "Ends", value: w.endsAt ? toDateInputValue(w.endsAt) : "Open-ended", section: "Window" },
    { label: "Resolved", value: w.resolvedAt ? toDateInputValue(w.resolvedAt) : null, section: "Window" },
    { label: "Reason", value: w.reason, wide: true, section: "Reason" },
    { label: "Internal Note", value: w.internalNote, wide: true, section: "Reason" },
  ];
}

function maintenanceStatus(w: MaintenanceWindow): ViewStatus {
  return isWindowActive(w) ? { label: "Active", tone: "warning" } : { label: "Ended", tone: "neutral" };
}

function windowSortValue(w: MaintenanceWindow, key: string): SortValue {
  switch (key) {
    case "id":
      return Number(w.id);
    case "court":
      return `${w.court.branch.name} ${w.court.code}`;
    case "reason":
      return w.reason;
    case "policy":
      return POLICY_LABELS[w.existingBookingsPolicy];
    case "status":
      return isWindowActive(w);
    default:
      return new Date(w.startsAt);
  }
}
