"use client";

import { useState } from "react";
import { map } from "lodash-es";
import { toast } from "sonner";
import { Eye, Plus, Pencil } from "lucide-react";
import { RecordViewDialog, type ViewField } from "../../_components/record-view-dialog";
import { useConfirmClose } from "../../_components/confirm-close";
import { DeletedItemsPanel } from "../../_components/deleted-items-panel";
import { ManageFilterBar } from "../../_components/manage-filter-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { TableSkeletonRows, ListCountSkeleton } from "../../_components/table-skeleton";
import { ActorCell } from "../../_components/actor-cell";
import { InternalNoteField } from "../../_components/internal-note-field";
import { SortableHead, useTableSort } from "../../_components/table-sort";
import { TablePagination } from "../../_components/table-pagination";
import { RefreshBar } from "../../_components/refresh-bar";
import { useServerList } from "../../_components/use-server-list";
import { dateToShortDate } from "@/lib/time";

type Sport = {
  id: string;
  name: string;
  code: string;
  internalNote: string | null;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
  _count: { courts: number };
};

/** `GET /api/admin/sports?limit=…` — one page plus the total. */
type SportPage = {
  sports: Sport[];
  /** Every sport — what the pager pages through. */
  total: number;
  /** Every sport, unfiltered. */
  overall: number;
};

const EMPTY_FORM = { name: "", code: "", internalNote: "" };

/** Settings › Sports, paged by the server (2026-11-02) — see useServerList. */
export function SportsClient() {
  const sort = useTableSort({ key: "id", dir: "desc" });
  // No chips and no search on this list, so only the sort goes along. The
  // Deleted chip shows its own panel and never reaches this request.
  const filters = { sort: sort.sort.key, dir: sort.sort.dir };
  const { data, isLoading, mutate, pagination, refetching } = useServerList<SportPage>(
    "/api/admin/sports",
    filters,
    "Failed to load sports.",
  );
  const sports = data?.sports ?? [];
  const total = data?.total ?? 0;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<Sport | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Sport | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewTarget, setViewTarget] = useState<Sport | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  function openEdit(sport: Sport) {
    setEditing(sport);
    setForm({ name: sport.name, code: sport.code, internalNote: sport.internalNote ?? "" });
    setDrawerOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    const url = editing ? `/api/admin/sports/${editing.id}` : "/api/admin/sports";
    const method = editing ? "PATCH" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success(editing ? "Sport updated." : "Sport created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/sports/${deleteTarget.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("Sport deleted.");
    setDeleteTarget(null);
    mutate();
  }

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        {statusFilter === "deleted" ? null : (
          <p className="text-[13px] text-[#6B685F]">
            {isLoading ? <ListCountSkeleton /> : `${total} sport${total === 1 ? "" : "s"}`}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button onClick={openCreate} size="lg" variant="gradient" className="px-5">
            <Plus className="h-4 w-4" />
            Add Sport
          </Button>
        </div>
      </div>

      {/* No status enum on this list — the bar carries the All/Deleted pair. */}
      <ManageFilterBar chips={[]} status={statusFilter} onStatusChange={setStatusFilter} showDeleted />

      {statusFilter === "deleted" ? (
        <DeletedItemsPanel
          apiBase="/api/admin/sports"
          dataKey="sports"
          getLabel={(g: Sport) => g.name}
          getDetail={(g: Sport) => g.code}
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
                <SortableHead sort={sort} sortKey="code">Code</SortableHead>
                <SortableHead sort={sort} sortKey="courts" defaultDir="desc">Courts</SortableHead>
                <SortableHead sort={sort} sortKey="createdAt" defaultDir="desc">Created By</SortableHead>
                <SortableHead sort={sort} sortKey="updatedAt" defaultDir="desc">Updated By</SortableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody className={refetching ? "opacity-60 transition-opacity duration-200" : "transition-opacity duration-200"}>
              {isLoading ? <TableSkeletonRows columns={7} /> : null}
              {map(sports, (g) => (
                <TableRow key={g.id} className="cursor-pointer" onClick={() => setViewTarget(g)}>
                  <TableCell className="text-[#6B685F] tabular-nums">{g.id}</TableCell>
                  <TableCell className="font-medium">{g.name}</TableCell>
                  <TableCell className="text-[#6B685F]">{g.code}</TableCell>
                  <TableCell className="text-[#6B685F]">{g._count.courts}</TableCell>
                  <ActorCell name={g.createdByName} at={g.createdAt} />
                  <ActorCell name={g.updatedByName} at={g.updatedAt} />
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewTarget(g);
                      }}
                      aria-label={`View ${g.name}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={(e) => {
     e.stopPropagation();
     openEdit(g);
   }} aria-label={`Edit ${g.name}`}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && sports.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-10 text-center text-[13px] text-[#8A8598]">
                    No sports yet — add the first one.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <TablePagination pagination={pagination} label="sports" />
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit Sport" : "Add Sport"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="space-y-1.5">
              <Label htmlFor="sport-name" required>Name</Label>
              <Input
                id="sport-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Pickleball"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sport-code" required>Code</Label>
              <Input
                id="sport-code"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="e.g. pickleball"
              />
            </div>
            <InternalNoteField
              id="sport-internal-note"
              value={form.internalNote}
              onChange={(internalNote) => setForm({ ...form, internalNote })}
            />
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={saving || !form.name.trim() || !form.code.trim()} variant="gradient">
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
                ? `This sport is used by ${deleteTarget._count.courts} court(s) and can't be deleted until they're reassigned.`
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

      <RecordViewDialog
        open={!!viewTarget}
        onOpenChange={(open) => !open && setViewTarget(null)}
        title={viewTarget?.name ?? ""}
        subtitle="Sport"
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? sportFields(viewTarget) : []}
      />
    </div>
  );
}

function sportFields(g: Sport): ViewField[] {
  return [
    { label: "Name", value: g.name },
    { label: "Code", value: g.code },
    { label: "Courts using it", value: g._count.courts },
    { label: "Internal Note", value: g.internalNote, wide: true },
    { label: "Created by", value: `${g.createdByName ?? "—"} · ${dateToShortDate(g.createdAt)}`, meta: true },
    { label: "Updated by", value: `${g.updatedByName ?? "—"} · ${dateToShortDate(g.updatedAt)}`, meta: true },
  ];
}
