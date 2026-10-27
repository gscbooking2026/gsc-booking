"use client";

import { useState } from "react";
import { filter, map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Eye, Plus, Pencil } from "lucide-react";
import { RecordViewDialog, type ViewField, type ViewStatus } from "../../_components/record-view-dialog";
import { useConfirmClose } from "../../_components/confirm-close";
import { DeletedItemsPanel } from "../../_components/deleted-items-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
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
import { fetcher } from "@/lib/fetcher";
import { TableSkeletonRows, ListCountSkeleton } from "../../_components/table-skeleton";
import { ManageFilterBar, chipCounts, matchesQuery } from "../../_components/manage-filter-bar";
import { ActorCell } from "../../_components/actor-cell";
import { SortableHead, useTableSort, type SortValue } from "../../_components/table-sort";
import { TablePagination, useTablePagination } from "../../_components/table-pagination";
import { InternalNoteField } from "../../_components/internal-note-field";
import { COURT_STATUSES } from "@/lib/core/courts";
import { dateToShortDate, hhmmTo12Hour } from "@/lib/time";

type Court = {
  id: string;
  code: string;
  status: (typeof COURT_STATUSES)[number];
  isActive: boolean;
  branch: { id: string; name: string };
  courtType: { id: string; name: string };
  /** Earliest and latest open hour of this court's type, as "HH:MM". */
  availableHours: { from: string; to: string } | null;
  sports: { sport: { id: string; name: string } }[];
  internalNote: string | null;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

type Option = { id: string; name: string };

const STATUS_CHIPS = [
  { value: "active", label: "Active" },
];

const EMPTY_FORM = {
  internalNote: "",
  branchId: "",
  courtTypeId: "",
  code: "",
  status: "active" as (typeof COURT_STATUSES)[number],
  isActive: true,
  sportId: "",
};

export function CourtsClient() {
  const { data, isLoading, mutate } = useSWR<{ courts: Court[] }>("/api/admin/courts", fetcher, {
    onError: () => toast.error("Failed to load courts."),
  });
  const { data: branchData, isLoading: branchesLoading } = useSWR<{ branches: Option[] }>(
    "/api/admin/branches",
    fetcher,
  );
  const { data: courtTypeData, isLoading: courtTypesLoading } = useSWR<{ courtTypes: Option[] }>(
    "/api/admin/court-types",
    fetcher,
  );
  const { data: sportData, isLoading: sportsLoading } = useSWR<{ sports: Option[] }>("/api/admin/sports", fetcher);
  const branches = branchData?.branches ?? [];
  const courtTypes = courtTypeData?.courtTypes ?? [];
  const sports = sportData?.sports ?? [];
  // The prerequisite notice below must not fire on an empty list that simply
  // hasn't arrived yet — that reads as "you have no branches" mid-load.
  const optionsLoading = branchesLoading || courtTypesLoading || sportsLoading;
  const allCourts = data?.courts ?? [];

  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const matchesChip = (c: Court, chip: string) => chip === "all" || c.status === chip;
  const searched = filter(allCourts, (c) => matchesQuery(search, c.code, c.branch.name, c.courtType.name));
  const courts = filter(searched, (c) => matchesChip(c, statusFilter));
  const counts = chipCounts(searched, STATUS_CHIPS, matchesChip);
  const filtered = statusFilter !== "all" || search.trim() !== "";
  const sort = useTableSort({ key: "id", dir: "desc" });
  const sortedCourts = sort.apply(courts, courtSortValue);
  const pagination = useTablePagination(sortedCourts);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<Court | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Court | null>(null);
  const [viewTarget, setViewTarget] = useState<Court | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  function openEdit(court: Court) {
    setEditing(court);
    setForm({
    internalNote: court.internalNote ?? "",
      branchId: court.branch.id,
      courtTypeId: court.courtType.id,
      code: court.code,
      status: court.status,
      isActive: court.isActive,
      // A court maps to one sport now; older courts may still carry several, so the
      // first is what the picker shows.
      sportId: court.sports[0]?.sport.id ?? "",
    });
    setDrawerOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    const url = editing ? `/api/admin/courts/${editing.id}` : "/api/admin/courts";
    const method = editing ? "PATCH" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        internalNote: form.internalNote || null,
        branchId: form.branchId,
        courtTypeId: form.courtTypeId,
        code: form.code,
        status: form.status,
        isActive: form.isActive,
        sportId: form.sportId,
      }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success(editing ? "Court updated." : "Court created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/courts/${deleteTarget.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("Court deleted.");
    setDeleteTarget(null);
    mutate();
  }

  const canSave = form.branchId && form.courtTypeId && form.code.trim() && form.sportId;
  const readyToCreate = branches.length > 0 && courtTypes.length > 0 && sports.length > 0;

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        {statusFilter === "deleted" ? null : (
          <p className="text-[13px] text-[#6B685F]">
            {isLoading ? (
              <ListCountSkeleton />
            ) : filtered ? (
              `${courts.length} of ${allCourts.length} courts`
            ) : (
              `${courts.length} court${courts.length === 1 ? "" : "s"}`
            )}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            onClick={openCreate}
            size="lg"
            disabled={optionsLoading || !readyToCreate}
            variant="gradient"
            className="px-5"
          >
            <Plus className="h-4 w-4" />
            Add Court
          </Button>
        </div>
      </div>

      {!isLoading && !optionsLoading && !readyToCreate ? (
        <p className="mb-4 text-[12.5px] text-[#B5731B]">
          Add at least one Branch, Court Type and Sport before creating a court.
        </p>
      ) : null}

      <ManageFilterBar
        showDeleted
        chips={STATUS_CHIPS}
        status={statusFilter}
        onStatusChange={setStatusFilter}
        counts={counts}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search code, branch, type…"
        meta="Sorted by newest"
      />

      {statusFilter === "deleted" ? (
        <DeletedItemsPanel
          apiBase="/api/admin/courts"
          dataKey="courts"
          getLabel={(c: Court) => c.code}
          getDetail={(c: Court) => `${c.branch.name} · ${c.courtType.name}`}
          onRestored={mutate}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead sort={sort} sortKey="id" defaultDir="desc" className="w-[70px]">ID</SortableHead>
                <SortableHead sort={sort} sortKey="code">Code</SortableHead>
                <SortableHead sort={sort} sortKey="branch">Branch</SortableHead>
                <SortableHead sort={sort} sortKey="type">Type</SortableHead>
                <SortableHead sort={sort} sortKey="availableHours">Available Hours</SortableHead>
                <SortableHead sort={sort} sortKey="sport">Sport</SortableHead>
                <SortableHead sort={sort} sortKey="status">Status</SortableHead>
                <SortableHead sort={sort} sortKey="createdAt" defaultDir="desc">Created By</SortableHead>
                <SortableHead sort={sort} sortKey="updatedAt" defaultDir="desc">Updated By</SortableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? <TableSkeletonRows columns={10} /> : null}
              {map(pagination.rows, (c) => (
                <TableRow key={c.id} className="cursor-pointer" onClick={() => setViewTarget(c)}>
                  <TableCell className="text-[#6B685F] tabular-nums">{c.id}</TableCell>
                  <TableCell className="font-medium">{c.code}</TableCell>
                  <TableCell className="text-[#6B685F]">{c.branch.name}</TableCell>
                  <TableCell className="text-[#6B685F]">{c.courtType.name}</TableCell>
                  <TableCell className="whitespace-nowrap text-[#6B685F]">
                    {c.availableHours ? (
                      `${hhmmTo12Hour(c.availableHours.from)} – ${hhmmTo12Hour(c.availableHours.to)}`
                    ) : (
                      <span className="text-[#8A8598]">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {map(c.sports, (g) => (
                        <Badge key={g.sport.id} variant="secondary">
                          {g.sport.name}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    {c.status === "active" ? (
                      <Badge className="bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]">Active</Badge>
                    ) : (
                      <Badge className="bg-[#FCEFD8] text-[#B5731B] hover:bg-[#FCEFD8]">Maintenance</Badge>
                    )}
                  </TableCell>
                  <ActorCell name={c.createdByName} at={c.createdAt} />
                  <ActorCell name={c.updatedByName} at={c.updatedAt} />
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewTarget(c);
                      }}
                      aria-label={`View ${c.code}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={(e) => {
     e.stopPropagation();
     openEdit(c);
   }} aria-label={`Edit ${c.code}`}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && courts.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={11} className="py-10 text-center text-[13px] text-[#8A8598]">
                    {filtered ? "No courts match these filters." : "No courts yet — add the first one."}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <TablePagination pagination={pagination} label="courts" />
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit Court" : "Add Court"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="space-y-1.5">
              <Label required>Branch</Label>
              <Select
                value={form.branchId}
                onValueChange={(v) => v && setForm({ ...form, branchId: v })}
                items={Object.fromEntries(map(branches, (b) => [b.id, b.name]))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select a branch" />
                </SelectTrigger>
                <SelectContent>
                  {map(branches, (b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label required>Court Type</Label>
              <Select
                value={form.courtTypeId}
                onValueChange={(v) => v && setForm({ ...form, courtTypeId: v })}
                items={Object.fromEntries(map(courtTypes, (t) => [t.id, t.name]))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select a court type" />
                </SelectTrigger>
                <SelectContent>
                  {map(courtTypes, (t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="court-code" required>Code</Label>
              <Input id="court-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="C1" />
            </div>
            <div className="flex items-center justify-between rounded-lg border border-[#E4E1DA] px-3 py-2.5">
              <Label htmlFor="court-active" className="cursor-pointer">
                Active
              </Label>
              <Switch
                id="court-active"
                checked={form.isActive}
                onCheckedChange={(checked) => setForm({ ...form, isActive: checked })}
              />
            </div>
            <div className="space-y-1.5">
              <Label required>Sport</Label>
              {sports.length === 0 ? (
                <p className="rounded-lg border border-[#E4E1DA] p-3 text-[12px] text-[#8A8598]">
                  Add at least one Sport first.
                </p>
              ) : (
                <Select
                  value={form.sportId}
                  onValueChange={(v) => v && setForm({ ...form, sportId: v })}
                  items={Object.fromEntries(map(sports, (g) => [g.id, g.name]))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select a sport" />
                  </SelectTrigger>
                  <SelectContent>
                    {map(sports, (g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {g.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <InternalNoteField
              id="court-internal-note"
              value={form.internalNote}
              onChange={(internalNote) => setForm({ ...form, internalNote })}
            />
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={saving || !canSave} variant="gradient">
              {saving ? "Saving…" : "Save"}
            </Button>
          </SheetFooter>
          {closeGuard.confirmDialog}
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &ldquo;{deleteTarget?.code}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>You can restore it later from Deleted Items.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <RecordViewDialog
        open={!!viewTarget}
        onOpenChange={(open) => !open && setViewTarget(null)}
        title={viewTarget?.code ?? ""}
        subtitle={viewTarget ? `${viewTarget.branch.name} · ${viewTarget.courtType.name}` : null}
        status={viewTarget ? courtStatus(viewTarget) : null}
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? courtFields(viewTarget) : []}
      />
    </div>
  );
}

function courtFields(c: Court): ViewField[] {
  return [
    { label: "Code", value: c.code },
    { label: "Sport", value: map(c.sports, (g) => g.sport.name).join(", ") },
    { label: "Branch", value: c.branch.name },
    { label: "Court type", value: c.courtType.name },
    {
      label: "Available hours",
      value: c.availableHours
        ? `${hhmmTo12Hour(c.availableHours.from)} – ${hhmmTo12Hour(c.availableHours.to)}`
        : null,
      section: "Bookable",
    },
    { label: "Listed for booking", value: c.isActive ? "Yes" : "No", section: "Bookable" },
    { label: "Internal Note", value: c.internalNote, wide: true },
    { label: "Created by", value: `${c.createdByName ?? "—"} · ${dateToShortDate(c.createdAt)}`, meta: true },
    { label: "Updated by", value: `${c.updatedByName ?? "—"} · ${dateToShortDate(c.updatedAt)}`, meta: true },
  ];
}

function courtStatus(c: Court): ViewStatus {
  return c.status === "active"
    ? { label: "Active", tone: "positive" }
    : { label: "Maintenance", tone: "warning" };
}

function courtSortValue(c: Court, key: string): SortValue {
  switch (key) {
    case "id":
      return Number(c.id);
    case "branch":
      return c.branch.name;
    case "type":
      return c.courtType.name;
    case "availableHours":
      return c.availableHours?.from;
    case "sport":
      return c.sports[0]?.sport.name;
    case "status":
      return c.status;
    case "createdAt":
      return new Date(c.createdAt);
    case "updatedAt":
      return new Date(c.updatedAt);
    default:
      return c.code;
  }
}
