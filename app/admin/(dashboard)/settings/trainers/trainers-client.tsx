"use client";

import { useState } from "react";
import { filter, includes, map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Eye, Plus, Pencil } from "lucide-react";
import { RecordViewDialog, type ViewField, type ViewStatus } from "../../_components/record-view-dialog";
import { useConfirmClose } from "../../_components/confirm-close";
import { DeletedItemsPanel } from "../../_components/deleted-items-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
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
import { TableSkeletonRows, ListCountSkeleton, OptionsSkeleton } from "../../_components/table-skeleton";
import { ManageFilterBar } from "../../_components/manage-filter-bar";
import { ActorCell } from "../../_components/actor-cell";
import { InternalNoteField } from "../../_components/internal-note-field";
import { SortableHead, useTableSort } from "../../_components/table-sort";
import { TablePagination } from "../../_components/table-pagination";
import { RefreshBar } from "../../_components/refresh-bar";
import { useDebouncedValue } from "../../_components/use-debounced-value";
import { useServerList } from "../../_components/use-server-list";
import { TRAINER_STATUSES } from "@/lib/core/trainers";
import { dateToShortDate } from "@/lib/time";
import { formatCurrency } from "@/lib/format";

type Trainer = {
  id: string;
  name: string;
  contact: string | null;
  branch: { id: string; name: string } | null;
  sports: { sport: { id: string; name: string } }[];
  hourlyRate: string | null;
  status: (typeof TRAINER_STATUSES)[number];
  internalNote: string | null;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

type Option = { id: string; name: string };

/** `GET /api/admin/trainers?limit=…` — one page plus the counts. */
type TrainerPage = {
  trainers: Trainer[];
  /** Every trainer matching search + chip — what the pager pages through. */
  total: number;
  /** Per chip over search alone: "all", "available", "on_leave". */
  counts: Record<string, number>;
  /** Every trainer, unfiltered. */
  overall: number;
};

const STATUS_CHIPS = [
  { value: "available", label: "Available" },
  { value: "on_leave", label: "On Leave" },
];

const NO_BRANCH = "__none__";

const EMPTY_FORM = {
  internalNote: "",
  name: "",
  contact: "",
  branchId: NO_BRANCH,
  sportIds: [] as string[],
  hourlyRate: "",
  status: "available" as (typeof TRAINER_STATUSES)[number],
};

/** Settings › Trainers, paged by the server (2026-11-02) — see useServerList. */
export function TrainersClient() {
  const { data: branchData } = useSWR<{ branches: Option[] }>("/api/admin/branches", fetcher);
  const { data: sportData, isLoading: sportsLoading } = useSWR<{ sports: Option[] }>("/api/admin/sports", fetcher);
  const branches = branchData?.branches ?? [];
  const sports = sportData?.sports ?? [];

  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search.trim());
  const sort = useTableSort({ key: "id", dir: "desc" });

  const filters = {
    // The Deleted chip shows its own panel; the chip counts above it still
    // come from this request, so it asks for every live trainer meanwhile.
    status: statusFilter === "deleted" ? "all" : statusFilter,
    q: query,
    sort: sort.sort.key,
    dir: sort.sort.dir,
  };
  const { data, isLoading, mutate, pagination, refetching } = useServerList<TrainerPage>(
    "/api/admin/trainers",
    filters,
    "Failed to load trainers.",
  );
  const trainers = data?.trainers ?? [];
  const total = data?.total ?? 0;
  const filtered = statusFilter !== "all" || query !== "";

  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<Trainer | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Trainer | null>(null);
  const [viewTarget, setViewTarget] = useState<Trainer | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  function openEdit(trainer: Trainer) {
    setEditing(trainer);
    setForm({
    internalNote: trainer.internalNote ?? "",
      name: trainer.name,
      contact: trainer.contact ?? "",
      branchId: trainer.branch?.id ?? NO_BRANCH,
      sportIds: map(trainer.sports, (g) => g.sport.id),
      hourlyRate: trainer.hourlyRate ?? "",
      status: trainer.status,
    });
    setDrawerOpen(true);
  }

  function toggleSport(id: string) {
    setForm((f) => ({
      ...f,
      sportIds: includes(f.sportIds, id) ? filter(f.sportIds, (g) => g !== id) : [...f.sportIds, id],
    }));
  }

  async function handleSave() {
    setSaving(true);
    const url = editing ? `/api/admin/trainers/${editing.id}` : "/api/admin/trainers";
    const method = editing ? "PATCH" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        internalNote: form.internalNote || null,
        name: form.name,
        contact: form.contact || null,
        branchId: form.branchId === NO_BRANCH ? null : form.branchId,
        sportIds: form.sportIds,
        hourlyRate: form.hourlyRate || null,
        status: form.status,
      }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success(editing ? "Trainer updated." : "Trainer created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/trainers/${deleteTarget.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("Trainer deleted.");
    setDeleteTarget(null);
    mutate();
  }

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        {statusFilter === "deleted" ? null : (
          <p className="text-[13px] text-[#6B685F]">
            {isLoading ? (
              <ListCountSkeleton />
            ) : filtered ? (
              `${total} of ${data?.overall ?? 0} trainers`
            ) : (
              `${total} trainer${total === 1 ? "" : "s"}`
            )}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button onClick={openCreate} size="lg" variant="gradient" className="px-5">
            <Plus className="h-4 w-4" />
            Add Trainer
          </Button>
        </div>
      </div>

      <ManageFilterBar
        showDeleted
        chips={STATUS_CHIPS}
        status={statusFilter}
        onStatusChange={setStatusFilter}
        counts={data?.counts}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search name, contact…"
        meta="Sorted by newest"
      />

      {statusFilter === "deleted" ? (
        <DeletedItemsPanel
          apiBase="/api/admin/trainers"
          dataKey="trainers"
          getLabel={(t: Trainer) => t.name}
          getDetail={(t: Trainer) => t.branch?.name ?? null}
          onRestored={mutate}
        />
      ) : (
        <div
          className="relative overflow-hidden rounded-xl border border-[#E4E1DA] bg-white"
          aria-busy={isLoading || refetching}
        >
          <RefreshBar active={refetching} className="absolute top-0 z-10" />
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead sort={sort} sortKey="id" defaultDir="desc" className="w-[70px]">ID</SortableHead>
                <SortableHead sort={sort} sortKey="name">Name</SortableHead>
                <SortableHead sort={sort} sortKey="branch">Branch</SortableHead>
                <SortableHead sort={sort} sortKey="contact">Contact</SortableHead>
                <SortableHead sort={sort} sortKey="sports" defaultDir="desc">Sports</SortableHead>
                <SortableHead sort={sort} sortKey="status">Status</SortableHead>
                <SortableHead sort={sort} sortKey="createdAt" defaultDir="desc">Created By</SortableHead>
                <SortableHead sort={sort} sortKey="updatedAt" defaultDir="desc">Updated By</SortableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody className={refetching ? "opacity-60 transition-opacity duration-200" : "transition-opacity duration-200"}>
              {isLoading ? <TableSkeletonRows columns={9} /> : null}
              {map(trainers, (t) => (
                <TableRow key={t.id} className="cursor-pointer" onClick={() => setViewTarget(t)}>
                  <TableCell className="text-[#6B685F] tabular-nums">{t.id}</TableCell>
                  <TableCell className="font-medium">{t.name}</TableCell>
                  <TableCell className="text-[#6B685F]">{t.branch?.name ?? "Any branch"}</TableCell>
                  <TableCell className="text-[#6B685F]">{t.contact ?? "—"}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {map(t.sports, (g) => (
                        <Badge key={g.sport.id} variant="secondary">
                          {g.sport.name}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    {t.status === "available" ? (
                      <Badge className="bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]">Available</Badge>
                    ) : (
                      <Badge variant="secondary">On Leave</Badge>
                    )}
                  </TableCell>
                  <ActorCell name={t.createdByName} at={t.createdAt} />
                  <ActorCell name={t.updatedByName} at={t.updatedAt} />
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewTarget(t);
                      }}
                      aria-label={`View ${t.name}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={(e) => {
     e.stopPropagation();
     openEdit(t);
   }} aria-label={`Edit ${t.name}`}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && trainers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="py-10 text-center text-[13px] text-[#8A8598]">
                    {filtered ? "No trainers match these filters." : "No trainers yet — add the first one."}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <TablePagination pagination={pagination} label="trainers" />
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit Trainer" : "Add Trainer"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="space-y-1.5">
              <Label htmlFor="trainer-name" required>Name</Label>
              <Input id="trainer-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="trainer-contact">Contact</Label>
              <Input
                id="trainer-contact"
                value={form.contact}
                onChange={(e) => setForm({ ...form, contact: e.target.value })}
                placeholder="Phone or Telegram handle"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Branch</Label>
              <Select
                value={form.branchId}
                onValueChange={(v) => v && setForm({ ...form, branchId: v })}
                items={{ [NO_BRANCH]: "Any branch", ...Object.fromEntries(map(branches, (b) => [b.id, b.name])) }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_BRANCH}>Any branch</SelectItem>
                  {map(branches, (b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Sports</Label>
              <div className="flex flex-wrap gap-3 rounded-lg border border-[#E4E1DA] p-3">
                {sportsLoading ? (
                  <OptionsSkeleton />
                ) : sports.length === 0 ? (
                  <p className="text-[12px] text-[#8A8598]">Add at least one Sport first.</p>
                ) : (
                  map(sports, (g) => (
                    <label key={g.id} className="flex items-center gap-1.5 text-[13px]">
                      <Checkbox checked={includes(form.sportIds, g.id)} onCheckedChange={() => toggleSport(g.id)} />
                      {g.name}
                    </label>
                  ))
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="trainer-rate">Hourly Rate</Label>
                <Input
                  id="trainer-rate"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.hourlyRate}
                  onChange={(e) => setForm({ ...form, hourlyRate: e.target.value })}
                  placeholder="Payroll only"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Active</Label>
                <Select
                  value={form.status}
                  onValueChange={(v) => v && setForm({ ...form, status: v as typeof form.status })}
                  items={{ available: "Available", on_leave: "On Leave" }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="available">Available</SelectItem>
                    <SelectItem value="on_leave">On Leave</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <InternalNoteField
              id="trainer-internal-note"
              value={form.internalNote}
              onChange={(internalNote) => setForm({ ...form, internalNote })}
            />
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={saving || !form.name.trim()} variant="gradient">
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
        title={viewTarget?.name ?? ""}
        subtitle="Trainer"
        status={viewTarget ? trainerStatus(viewTarget) : null}
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? trainerFields(viewTarget) : []}
      />
    </div>
  );
}

function trainerFields(t: Trainer): ViewField[] {
  return [
    { label: "Name", value: t.name },
    { label: "Contact", value: t.contact },
    { label: "Branch", value: t.branch?.name ?? "Any branch" },
    { label: "Hourly rate", value: t.hourlyRate ? formatCurrency(t.hourlyRate) : null },
    { label: "Coaches", value: map(t.sports, (g) => g.sport.name).join(", "), wide: true, section: "Sports" },
    { label: "Internal Note", value: t.internalNote, wide: true },
    { label: "Created by", value: `${t.createdByName ?? "—"} · ${dateToShortDate(t.createdAt)}`, meta: true },
    { label: "Updated by", value: `${t.updatedByName ?? "—"} · ${dateToShortDate(t.updatedAt)}`, meta: true },
  ];
}

function trainerStatus(t: Trainer): ViewStatus {
  return t.status === "available"
    ? { label: "Available", tone: "positive" }
    : { label: "On leave", tone: "neutral" };
}
