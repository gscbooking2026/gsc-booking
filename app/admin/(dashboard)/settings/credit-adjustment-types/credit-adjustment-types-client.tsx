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

type CreditAdjustmentType = {
  id: string;
  name: string;
  internalNote: string | null;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

/** `GET /api/admin/credit-adjustment-types?limit=…` — one page plus the total. */
type CreditAdjustmentTypePage = {
  creditAdjustmentTypes: CreditAdjustmentType[];
  /** Every type — what the pager pages through. */
  total: number;
};

/** Settings › Credit Adjustment Types, paged by the server (2026-11-02) — see
 *  useServerList. No chips or search here, so only the sort is sent. */
export function CreditAdjustmentTypesClient() {
  const sort = useTableSort({ key: "id", dir: "desc" });
  const filters = { sort: sort.sort.key, dir: sort.sort.dir };
  const { data, isLoading, mutate, pagination, refetching } = useServerList<CreditAdjustmentTypePage>(
    "/api/admin/credit-adjustment-types",
    filters,
    "Failed to load adjustment types.",
  );
  const items = data?.creditAdjustmentTypes ?? [];
  const total = data?.total ?? 0;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<CreditAdjustmentType | null>(null);
  const [name, setName] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CreditAdjustmentType | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewTarget, setViewTarget] = useState<CreditAdjustmentType | null>(null);

  function openCreate() {
    setEditing(null);
    setName("");
    setInternalNote("");
    setDrawerOpen(true);
  }

  function openEdit(item: CreditAdjustmentType) {
    setEditing(item);
    setName(item.name);
    setInternalNote(item.internalNote ?? "");
    setDrawerOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    const url = editing ? `/api/admin/credit-adjustment-types/${editing.id}` : "/api/admin/credit-adjustment-types";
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

    toast.success(editing ? "Adjustment type updated." : "Adjustment type created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/credit-adjustment-types/${deleteTarget.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("Adjustment type deleted.");
    setDeleteTarget(null);
    mutate();
  }

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        {statusFilter === "deleted" ? null : (
          <p className="text-[13px] text-[#6B685F]">
            {isLoading ? <ListCountSkeleton /> : `${total} type${total === 1 ? "" : "s"}`}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button onClick={openCreate} size="lg" variant="gradient" className="px-5">
            <Plus className="h-4 w-4" />
            Add Type
          </Button>
        </div>
      </div>

      {/* No status enum on this list — the bar carries the All/Deleted pair. */}
      <ManageFilterBar chips={[]} status={statusFilter} onStatusChange={setStatusFilter} showDeleted />

      {statusFilter === "deleted" ? (
        <DeletedItemsPanel
          apiBase="/api/admin/credit-adjustment-types"
          dataKey="creditAdjustmentTypes"
          getLabel={(item: CreditAdjustmentType) => item.name}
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
                <SortableHead sort={sort} sortKey="createdAt" defaultDir="desc">Created By</SortableHead>
                <SortableHead sort={sort} sortKey="updatedAt" defaultDir="desc">Updated By</SortableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody className={refetching ? "opacity-60 transition-opacity duration-200" : "transition-opacity duration-200"}>
              {isLoading ? <TableSkeletonRows columns={5} /> : null}
              {map(items, (item) => (
                <TableRow key={item.id} className="cursor-pointer" onClick={() => setViewTarget(item)}>
                  <TableCell className="text-[#6B685F] tabular-nums">{item.id}</TableCell>
                  <TableCell className="font-medium">{item.name}</TableCell>
                  <ActorCell name={item.createdByName} at={item.createdAt} />
                  <ActorCell name={item.updatedByName} at={item.updatedAt} />
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewTarget(item);
                      }}
                      aria-label={`View ${item.name}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={(e) => {
     e.stopPropagation();
     openEdit(item);
   }} aria-label={`Edit ${item.name}`}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-10 text-center text-[13px] text-[#8A8598]">
                    No adjustment types yet — add the first one.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <TablePagination pagination={pagination} label="types" />
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit Adjustment Type" : "Add Adjustment Type"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="space-y-1.5">
              <Label htmlFor="adj-type-name" required>Name</Label>
              <Input
                id="adj-type-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Goodwill credit"
              />
            </div>
            <InternalNoteField id="adj-type-internal-note" value={internalNote} onChange={setInternalNote} />
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={saving || !name.trim()} variant="gradient">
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
        subtitle="Credit adjustment type"
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? adjustmentTypeFields(viewTarget) : []}
      />
    </div>
  );
}

function adjustmentTypeFields(item: CreditAdjustmentType): ViewField[] {
  return [
    { label: "Name", value: item.name, wide: true },
    { label: "Internal Note", value: item.internalNote, wide: true },
    { label: "Created by", value: `${item.createdByName ?? "—"} · ${dateToShortDate(item.createdAt)}`, meta: true },
    { label: "Updated by", value: `${item.updatedByName ?? "—"} · ${dateToShortDate(item.updatedAt)}`, meta: true },
  ];
}
