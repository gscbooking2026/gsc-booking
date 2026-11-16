"use client";

import { useState } from "react";
import { map } from "lodash-es";
import { toast } from "sonner";
import { Eye, Plus, Pencil } from "lucide-react";
import { RecordViewDialog, type ViewField, type ViewStatus } from "../../_components/record-view-dialog";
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
import { formatCurrency } from "@/lib/format";

type CreditPackage = {
  id: string;
  name: string;
  credits: string;
  price: string;
  badge: string | null;
  active: boolean;
  internalNote: string | null;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

/** `GET /api/admin/credit-packages?limit=…` — one page plus the total. */
type CreditPackagePage = {
  creditPackages: CreditPackage[];
  /** Every package — what the pager pages through. */
  total: number;
};

const EMPTY_FORM = { name: "", credits: "", price: "", badge: "", internalNote: "" };

/** Settings › Credit Packages, paged by the server (2026-11-02) — see
 *  useServerList. No chips or search here, so only the sort is sent. */
export function CreditPackagesClient() {
  const sort = useTableSort({ key: "id", dir: "desc" });
  const filters = { sort: sort.sort.key, dir: sort.sort.dir };
  const { data, isLoading, mutate, pagination, refetching } = useServerList<CreditPackagePage>(
    "/api/admin/credit-packages",
    filters,
    "Failed to load credit packages.",
  );
  const creditPackages = data?.creditPackages ?? [];
  const total = data?.total ?? 0;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<CreditPackage | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CreditPackage | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewTarget, setViewTarget] = useState<CreditPackage | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  function openEdit(pkg: CreditPackage) {
    setEditing(pkg);
    setForm({ name: pkg.name, credits: pkg.credits, price: pkg.price, badge: pkg.badge ?? "", internalNote: pkg.internalNote ?? "" });
    setDrawerOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    const url = editing ? `/api/admin/credit-packages/${editing.id}` : "/api/admin/credit-packages";
    const method = editing ? "PATCH" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        internalNote: form.internalNote || null,
        name: form.name,
        credits: form.credits,
        price: form.price,
        badge: form.badge || null,
      }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success(editing ? "Credit package updated." : "Credit package created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/credit-packages/${deleteTarget.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("Credit package deleted.");
    setDeleteTarget(null);
    mutate();
  }

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        {statusFilter === "deleted" ? null : (
          <p className="text-[13px] text-[#6B685F]">
            {isLoading ? <ListCountSkeleton /> : `${total} package${total === 1 ? "" : "s"}`}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button onClick={openCreate} size="lg" variant="gradient" className="px-5">
            <Plus className="h-4 w-4" />
            Add Package
          </Button>
        </div>
      </div>

      {/* No status enum on this list — the bar carries the All/Deleted pair. */}
      <ManageFilterBar chips={[]} status={statusFilter} onStatusChange={setStatusFilter} showDeleted />

      {statusFilter === "deleted" ? (
        <DeletedItemsPanel
          apiBase="/api/admin/credit-packages"
          dataKey="creditPackages"
          getLabel={(p: CreditPackage) => p.name}
          getDetail={(p: CreditPackage) => `${p.credits} credits`}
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
                <SortableHead sort={sort} sortKey="credits" defaultDir="desc">Credits</SortableHead>
                <SortableHead sort={sort} sortKey="price" defaultDir="desc" align="right">Price (USD)</SortableHead>
                <SortableHead sort={sort} sortKey="badge">Badge</SortableHead>
                <SortableHead sort={sort} sortKey="createdAt" defaultDir="desc">Created By</SortableHead>
                <SortableHead sort={sort} sortKey="updatedAt" defaultDir="desc">Updated By</SortableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody className={refetching ? "opacity-60 transition-opacity duration-200" : "transition-opacity duration-200"}>
              {isLoading ? <TableSkeletonRows columns={8} /> : null}
              {map(creditPackages, (p) => (
                <TableRow key={p.id} className="cursor-pointer" onClick={() => setViewTarget(p)}>
                  <TableCell className="text-[#6B685F] tabular-nums">{p.id}</TableCell>
                  <TableCell className="font-medium">{p.name}</TableCell>
                  <TableCell className="text-[#6B685F]">{p.credits}</TableCell>
                  <TableCell className="text-right text-[#6B685F] tabular-nums">{formatCurrency(p.price)}</TableCell>
                  <TableCell className="text-[#6B685F]">{p.badge ?? "—"}</TableCell>
                  <ActorCell name={p.createdByName} at={p.createdAt} />
                  <ActorCell name={p.updatedByName} at={p.updatedAt} />
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewTarget(p);
                      }}
                      aria-label={`View ${p.name}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={(e) => {
     e.stopPropagation();
     openEdit(p);
   }} aria-label={`Edit ${p.name}`}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && creditPackages.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-[13px] text-[#8A8598]">
                    No credit packages yet — add the first one.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <TablePagination pagination={pagination} label="packages" />
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit Credit Package" : "Add Credit Package"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="space-y-1.5">
              <Label htmlFor="pkg-name" required>Name</Label>
              <Input id="pkg-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pkg-credits" required>Credits</Label>
              <Input
                id="pkg-credits"
                type="number"
                min="0"
                step="1"
                value={form.credits}
                onChange={(e) => setForm({ ...form, credits: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pkg-price" required>Price (USD)</Label>
              <Input
                id="pkg-price"
                type="number"
                min="0"
                step="0.01"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pkg-badge">Badge (optional)</Label>
              <Input
                id="pkg-badge"
                value={form.badge}
                onChange={(e) => setForm({ ...form, badge: e.target.value })}
                placeholder="e.g. Most Popular"
              />
            </div>
            <InternalNoteField
              id="credit-package-internal-note"
              value={form.internalNote}
              onChange={(internalNote) => setForm({ ...form, internalNote })}
            />
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={saving || !form.name.trim() || !form.credits || !form.price} variant="gradient">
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
        subtitle="Credit package"
        status={viewTarget ? creditPackageStatus(viewTarget) : null}
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? creditPackageFields(viewTarget) : []}
      />
    </div>
  );
}

function creditPackageFields(p: CreditPackage): ViewField[] {
  return [
    { label: "Name", value: p.name },
    { label: "Badge", value: p.badge },
    { label: "Credits", value: p.credits, section: "Pricing" },
    { label: "Price", value: formatCurrency(p.price), section: "Pricing" },
    { label: "Internal Note", value: p.internalNote, wide: true },
    { label: "Created by", value: `${p.createdByName ?? "—"} · ${dateToShortDate(p.createdAt)}`, meta: true },
    { label: "Updated by", value: `${p.updatedByName ?? "—"} · ${dateToShortDate(p.updatedAt)}`, meta: true },
  ];
}

function creditPackageStatus(p: CreditPackage): ViewStatus {
  return p.active ? { label: "On sale", tone: "positive" } : { label: "Hidden", tone: "neutral" };
}
