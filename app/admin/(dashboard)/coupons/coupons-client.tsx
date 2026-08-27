"use client";

import { useState } from "react";
import { filter, includes, map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Eye, Plus, Pencil, Trash } from "lucide-react";
import { RecordViewDialog, type ViewField, type ViewStatus } from "../_components/record-view-dialog";
import { DeletedItemsSheet } from "../_components/deleted-items-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DatePicker } from "@/components/ui/date-picker";
import { Switch } from "@/components/ui/switch";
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
  SheetClose,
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
import { TableSkeletonRows, ListCountSkeleton, OptionsSkeleton } from "../_components/table-skeleton";
import { ManageFilterBar, chipCounts, matchesQuery } from "../_components/manage-filter-bar";
import { ActorCell } from "../_components/actor-cell";
import { InternalNoteField } from "../_components/internal-note-field";
import { dateToShortDate } from "@/lib/time";

type Coupon = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  discountType: "percent" | "fixed";
  discountValue: string;
  maxUse: number | null;
  usePerUser: number | null;
  validFrom: string;
  validTo: string;
  status: "live" | "paused";
  branches: { branch: { id: string; name: string } }[];
  internalNote: string | null;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

type Branch = { id: string; name: string };

const STATUS_CHIPS = [
  { value: "live", label: "Live" },
  { value: "paused", label: "Paused" },
];

function toDateInputValue(iso: string) {
  return iso.slice(0, 10);
}

const EMPTY_FORM = {
  internalNote: "",
  code: "",
  name: "",
  description: "",
  discountType: "percent" as "percent" | "fixed",
  discountValue: "",
  maxUse: "",
  // Kept alongside `usePerUser` so clearing the checkbox doesn't need a separate
  // "unlimited" sentinel — an unchecked box always saves null.
  limitPerCustomer: false,
  usePerUser: "",
  validFrom: "",
  validTo: "",
  status: "live" as "live" | "paused",
  branchIds: [] as string[],
};

export function CouponsClient() {
  const { data, isLoading, mutate } = useSWR<{ coupons: Coupon[] }>("/api/admin/coupons", fetcher, {
    onError: () => toast.error("Failed to load coupons."),
  });
  const { data: branchData, isLoading: branchesLoading } = useSWR<{ branches: Branch[] }>(
    "/api/admin/branches",
    fetcher,
  );
  const allCoupons = data?.coupons ?? [];
  const branches = branchData?.branches ?? [];

  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const matchesChip = (c: Coupon, chip: string) => chip === "all" || c.status === chip;
  const searched = filter(allCoupons, (c) => matchesQuery(search, c.code, c.name, c.description));
  const coupons = filter(searched, (c) => matchesChip(c, statusFilter));
  const counts = chipCounts(searched, STATUS_CHIPS, matchesChip);
  const filtered = statusFilter !== "all" || search.trim() !== "";

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<Coupon | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Coupon | null>(null);
  const [deletedOpen, setDeletedOpen] = useState(false);
  const [viewTarget, setViewTarget] = useState<Coupon | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  function openEdit(coupon: Coupon) {
    setEditing(coupon);
    setForm({
    internalNote: coupon.internalNote ?? "",
      code: coupon.code,
      name: coupon.name,
      description: coupon.description ?? "",
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
      maxUse: coupon.maxUse?.toString() ?? "",
      limitPerCustomer: coupon.usePerUser != null,
      usePerUser: coupon.usePerUser?.toString() ?? "",
      validFrom: toDateInputValue(coupon.validFrom),
      validTo: toDateInputValue(coupon.validTo),
      status: coupon.status,
      branchIds: map(coupon.branches, (b) => b.branch.id),
    });
    setDrawerOpen(true);
  }

  function toggleBranch(id: string) {
    setForm((f) => ({
      ...f,
      branchIds: includes(f.branchIds, id) ? filter(f.branchIds, (b) => b !== id) : [...f.branchIds, id],
    }));
  }

  function toggleAllBranches() {
    setForm((f) => ({
      ...f,
      branchIds: f.branchIds.length === branches.length ? [] : map(branches, (b) => b.id),
    }));
  }

  async function handleSave() {
    setSaving(true);
    const url = editing ? `/api/admin/coupons/${editing.id}` : "/api/admin/coupons";
    const method = editing ? "PATCH" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        internalNote: form.internalNote || null,
        code: form.code,
        name: form.name,
        description: form.description || null,
        discountType: form.discountType,
        discountValue: form.discountValue,
        maxUse: form.maxUse || null,
        usePerUser: form.limitPerCustomer ? form.usePerUser || null : null,
        validFrom: form.validFrom,
        validTo: form.validTo,
        status: form.status,
        branchIds: form.branchIds,
      }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success(editing ? "Coupon updated." : "Coupon created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/coupons/${deleteTarget.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("Coupon deleted.");
    setDeleteTarget(null);
    mutate();
  }

  const canSave =
    form.code.trim() &&
    form.name.trim() &&
    form.discountValue &&
    form.validFrom &&
    form.validTo &&
    form.branchIds.length > 0 &&
    (!form.limitPerCustomer || Number(form.usePerUser) > 0);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-[13px] text-[#6B685F]">
          {isLoading ? (
            <ListCountSkeleton />
          ) : filtered ? (
            `${coupons.length} of ${allCoupons.length} coupons`
          ) : (
            `${coupons.length} coupon${coupons.length === 1 ? "" : "s"}`
          )}
        </p>
        <div className="flex items-center gap-2">
          <Button onClick={() => setDeletedOpen(true)} size="lg" variant="outline">
            <Trash className="h-4 w-4" />
            Deleted Items
          </Button>
          <Button
            onClick={openCreate}
            size="lg"
            disabled={branchesLoading || branches.length === 0}
            variant="gradient"
            className="px-5"
          >
            <Plus className="h-4 w-4" />
            Add Coupon
          </Button>
        </div>
      </div>

      {!isLoading && !branchesLoading && branches.length === 0 ? (
        <p className="mb-4 text-[12.5px] text-[#B5731B]">Add at least one Branch before creating a coupon.</p>
      ) : null}

      <ManageFilterBar
        chips={STATUS_CHIPS}
        status={statusFilter}
        onStatusChange={setStatusFilter}
        counts={counts}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search code, name…"
        meta="Sorted by newest"
      />

      <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Discount</TableHead>
              <TableHead>Valid Through</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Created By</TableHead>
              <TableHead>Updated By</TableHead>
              <TableHead className="w-[100px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={8} /> : null}
            {map(coupons, (c) => (
              <TableRow key={c.id} className="cursor-pointer" onClick={() => setViewTarget(c)}>
                <TableCell className="font-medium">{c.code}</TableCell>
                <TableCell>{c.name}</TableCell>
                <TableCell className="text-[#6B685F]">
                  {c.discountType === "percent" ? `${c.discountValue}%` : `$${c.discountValue}`}
                </TableCell>
                <TableCell className="text-[#6B685F]">{toDateInputValue(c.validTo)}</TableCell>
                <TableCell>
                  {c.status === "live" ? (
                    <Badge className="bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]">Live</Badge>
                  ) : (
                    <Badge variant="secondary">Paused</Badge>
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
            {!isLoading && coupons.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="py-10 text-center text-[13px] text-[#8A8598]">
                  {filtered ? "No coupons match these filters." : "No coupons yet — add the first one."}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit Coupon" : "Add Coupon"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-code">Code</Label>
                <Input
                  id="coupon-code"
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                  placeholder="SUMMER25"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="coupon-name">Name</Label>
                <Input id="coupon-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="coupon-description">Description</Label>
              <Textarea
                id="coupon-description"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                rows={2}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Discount Type</Label>
                <Select
                  value={form.discountType}
                  onValueChange={(v) => v && setForm({ ...form, discountType: v as "percent" | "fixed" })}
                  items={{ percent: "Percentage", fixed: "Fixed Amount" }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="percent">Percentage</SelectItem>
                    <SelectItem value="fixed">Fixed Amount</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="coupon-value">Value {form.discountType === "percent" ? "(%)" : "($)"}</Label>
                <Input
                  id="coupon-value"
                  type="number"
                  min="0"
                  step={form.discountType === "percent" ? "1" : "0.01"}
                  value={form.discountValue}
                  onChange={(e) => setForm({ ...form, discountValue: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-valid-from">Valid From</Label>
                <DatePicker
                  value={form.validFrom}
                  onChange={(validFrom) => setForm({ ...form, validFrom })}
                  className="w-full"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="coupon-valid-to">Expires</Label>
                <DatePicker
                  value={form.validTo}
                  onChange={(validTo) => setForm({ ...form, validTo })}
                  className="w-full"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="coupon-max-use">Usage Limit (total)</Label>
              <Input
                id="coupon-max-use"
                type="number"
                min="1"
                step="1"
                value={form.maxUse}
                onChange={(e) => setForm({ ...form, maxUse: e.target.value })}
                placeholder="Unlimited"
              />
            </div>

            <div className="space-y-3 rounded-lg border border-[#E4E1DA] px-3 py-2.5">
              <label className="flex cursor-pointer items-center gap-2.5 text-[13px]">
                <Checkbox
                  checked={form.limitPerCustomer}
                  onCheckedChange={(checked) =>
                    setForm({ ...form, limitPerCustomer: checked, usePerUser: checked ? form.usePerUser : "" })
                  }
                />
                Limit uses per customer
              </label>
              {form.limitPerCustomer ? (
                <div className="space-y-1.5">
                  <Label htmlFor="coupon-use-per-user">Uses per Customer</Label>
                  <Input
                    id="coupon-use-per-user"
                    type="number"
                    min="1"
                    step="1"
                    value={form.usePerUser}
                    onChange={(e) => setForm({ ...form, usePerUser: e.target.value })}
                    placeholder="e.g. 1"
                  />
                </div>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>Applicable Branches</Label>
                <button
                  type="button"
                  onClick={toggleAllBranches}
                  className="cursor-pointer text-[12px] font-semibold text-[#1E3FBF]"
                >
                  {form.branchIds.length === branches.length ? "Clear all" : "All Branches"}
                </button>
              </div>
              <div className="flex flex-wrap gap-3 rounded-lg border border-[#E4E1DA] p-3">
                {branchesLoading ? <OptionsSkeleton /> : null}
                {map(branches, (b) => (
                  <label key={b.id} className="flex items-center gap-1.5 text-[13px]">
                    <Checkbox checked={includes(form.branchIds, b.id)} onCheckedChange={() => toggleBranch(b.id)} />
                    {b.name}
                  </label>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-[#E4E1DA] px-3 py-2.5">
              <div>
                <Label htmlFor="coupon-active" className="cursor-pointer">
                  Active
                </Label>
                <p className="text-[11.5px] text-[#8A8598]">
                  {form.status === "live" ? "Customers can redeem this code now." : "Coupon is paused."}
                </p>
              </div>
              <Switch
                id="coupon-active"
                checked={form.status === "live"}
                onCheckedChange={(checked) => setForm({ ...form, status: checked ? "live" : "paused" })}
              />
            </div>
            <InternalNoteField
              id="coupon-internal-note"
              value={form.internalNote}
              onChange={(internalNote) => setForm({ ...form, internalNote })}
            />
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={saving || !canSave} variant="gradient">
              {saving ? "Saving…" : editing ? "Save Changes" : "Save"}
            </Button>
            <SheetClose render={<Button variant="outline" />}>Cancel</SheetClose>
          </SheetFooter>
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
            <AlertDialogAction onClick={handleDelete}>Delete Coupon</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <DeletedItemsSheet
        open={deletedOpen}
        onOpenChange={setDeletedOpen}
        apiBase="/api/admin/coupons"
        dataKey="coupons"
        title="Deleted Coupons"
        getLabel={(c: Coupon) => c.code}
        getDetail={(c: Coupon) => c.name}
        onRestored={mutate}
      />

      <RecordViewDialog
        open={!!viewTarget}
        onOpenChange={(open) => !open && setViewTarget(null)}
        title={viewTarget?.code ?? ""}
        subtitle={viewTarget?.name}
        status={viewTarget ? couponStatus(viewTarget) : null}
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? couponFields(viewTarget) : []}
      />
    </div>
  );
}

function couponFields(c: Coupon): ViewField[] {
  return [
    { label: "Code", value: c.code },
    { label: "Name", value: c.name },
    { label: "Description", value: c.description, wide: true },
    {
      label: "Discount",
      value: c.discountType === "percent" ? `${c.discountValue}%` : `$${c.discountValue}`,
      section: "Discount",
    },
    { label: "Total uses", value: c.maxUse ?? "Unlimited", section: "Discount" },
    { label: "Uses per customer", value: c.usePerUser ?? "Unlimited", section: "Discount" },
    { label: "Valid from", value: toDateInputValue(c.validFrom), section: "Validity" },
    { label: "Valid to", value: toDateInputValue(c.validTo), section: "Validity" },
    {
      label: "Branches",
      value: c.branches.length ? map(c.branches, (b) => b.branch.name).join(", ") : "All branches",
      wide: true,
      section: "Validity",
    },
    { label: "Internal Note", value: c.internalNote, wide: true },
    { label: "Created by", value: `${c.createdByName ?? "—"} · ${dateToShortDate(c.createdAt)}`, meta: true },
    { label: "Updated by", value: `${c.updatedByName ?? "—"} · ${dateToShortDate(c.updatedAt)}`, meta: true },
  ];
}

function couponStatus(c: Coupon): ViewStatus {
  return c.status === "live" ? { label: "Live", tone: "positive" } : { label: "Paused", tone: "neutral" };
}
