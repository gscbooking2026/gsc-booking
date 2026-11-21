"use client";

import { useState } from "react";
import Image from "next/image";
import { filter, includes, map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Eye, Plus, Pencil } from "lucide-react";
import { RecordViewDialog, type ViewField, type ViewStatus } from "../../_components/record-view-dialog";
import { useConfirmClose } from "../../_components/confirm-close";
import { DeletedItemsPanel } from "../../_components/deleted-items-panel";
import { ManageFilterBar } from "../../_components/manage-filter-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { TableSkeletonRows, ListCountSkeleton, OptionsSkeleton } from "../../_components/table-skeleton";
import { ActorCell } from "../../_components/actor-cell";
import { InternalNoteField } from "../../_components/internal-note-field";
import { ImageUploadField } from "../../_components/image-upload-field";
import { SortableHead, useTableSort } from "../../_components/table-sort";
import { TablePagination } from "../../_components/table-pagination";
import { RefreshBar } from "../../_components/refresh-bar";
import { useServerList } from "../../_components/use-server-list";
import { fetcher } from "@/lib/fetcher";
import { dateToShortDate } from "@/lib/time";
import { formatCurrency } from "@/lib/format";
import { ADD_ON_IMAGE_TARGET } from "@/lib/core/add-on-rules";
import { readStoredImage, type StoredImage } from "@/lib/storage-images";

type AddOn = {
  id: string;
  name: string;
  price: string;
  couponApplicable: boolean;
  priceUnit: "booking" | "hour";
  isActive: boolean;
  internalNote: string | null;
  image: unknown;
  deletedAt: string | null;
  branches: { branch: { id: string; name: string } }[];
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

type Branch = { id: string; name: string };

/** `GET /api/admin/add-ons?limit=…` — one page plus the total. */
type AddOnPage = { addOns: AddOn[]; total: number };

const PRICE_UNIT_LABELS = { booking: "Per booking", hour: "Per hour" } as const;

/** "$5.00", or "$5.00 /h" for a per-hour add-on. */
function priceLabel(a: Pick<AddOn, "price" | "priceUnit">): string {
  return a.priceUnit === "hour" ? `${formatCurrency(a.price)} /h` : formatCurrency(a.price);
}

const EMPTY_FORM = {
  name: "",
  price: "",
  priceUnit: "booking" as "booking" | "hour",
  couponApplicable: true,
  isActive: true,
  branchIds: [] as string[],
  internalNote: "",
  image: null as StoredImage | null,
};

/** Settings › Add-ons (2026-11-18): extras a customer adds to a
 *  booking. Branch-scoped like coupons; the coupon switch decides whether a
 *  promo code discounts the add-on. */
export function AddOnsClient() {
  const sort = useTableSort({ key: "id", dir: "desc" });
  const filters = { sort: sort.sort.key, dir: sort.sort.dir };
  const { data, isLoading, mutate, pagination, refetching } = useServerList<AddOnPage>(
    "/api/admin/add-ons",
    filters,
    "Failed to load add-ons.",
  );
  const { data: branchData, isLoading: branchesLoading } = useSWR<{ branches: Branch[] }>(
    "/api/admin/branches",
    fetcher,
  );
  const branches = branchData?.branches ?? [];
  const addOns = data?.addOns ?? [];
  const total = data?.total ?? 0;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<AddOn | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [uploadsPending, setUploadsPending] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState<AddOn | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewTarget, setViewTarget] = useState<AddOn | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  function openEdit(a: AddOn) {
    setEditing(a);
    setForm({
      name: a.name,
      price: a.price,
      priceUnit: a.priceUnit,
      couponApplicable: a.couponApplicable,
      isActive: a.isActive,
      branchIds: map(a.branches, (b) => b.branch.id),
      internalNote: a.internalNote ?? "",
      image: readStoredImage(a.image),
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

  async function save(id: string | null, body: typeof EMPTY_FORM) {
    const res = await fetch(id ? `/api/admin/add-ons/${id}` : "/api/admin/add-ons", {
      method: id ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, internalNote: body.internalNote || null }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err.error ?? "Failed to save.");
      return false;
    }
    return true;
  }

  async function handleSave() {
    setSaving(true);
    const ok = await save(editing?.id ?? null, form);
    setSaving(false);
    if (!ok) return;
    toast.success(editing ? "Add-on updated." : "Add-on created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/add-ons/${deleteTarget.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("Add-on deleted.");
    setDeleteTarget(null);
    mutate();
  }

  const canSave =
    form.name.trim() !== "" && form.price !== "" && form.branchIds.length > 0 && uploadsPending === 0;

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        {statusFilter === "deleted" ? null : (
          <p className="text-[13px] text-[#6B685F]">
            {isLoading ? <ListCountSkeleton /> : `${total} add-on${total === 1 ? "" : "s"}`}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            onClick={openCreate}
            size="lg"
            variant="gradient"
            className="px-5"
            disabled={branchesLoading || branches.length === 0}
          >
            <Plus className="h-4 w-4" />
            Add Add-on
          </Button>
        </div>
      </div>

      <ManageFilterBar chips={[]} status={statusFilter} onStatusChange={setStatusFilter} showDeleted />

      {statusFilter === "deleted" ? (
        <DeletedItemsPanel
          apiBase="/api/admin/add-ons"
          dataKey="addOns"
          getLabel={(a: AddOn) => a.name}
          getDetail={(a: AddOn) => priceLabel(a)}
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
                <SortableHead sort={sort} sortKey="price" defaultDir="desc" align="right">Price (USD)</SortableHead>
                <TableHead>Branches</TableHead>
                <TableHead>Coupon</TableHead>
                <SortableHead sort={sort} sortKey="status">Status</SortableHead>
                <SortableHead sort={sort} sortKey="createdAt" defaultDir="desc">Created By</SortableHead>
                <SortableHead sort={sort} sortKey="updatedAt" defaultDir="desc">Updated By</SortableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody className={refetching ? "opacity-60 transition-opacity duration-200" : "transition-opacity duration-200"}>
              {isLoading ? <TableSkeletonRows columns={9} /> : null}
              {map(addOns, (a) => (
                <TableRow key={a.id} className="cursor-pointer" onClick={() => setViewTarget(a)}>
                  <TableCell className="text-[#6B685F] tabular-nums">{a.id}</TableCell>
                  <TableCell className="font-medium">
                    <span className="flex items-center gap-2.5">
                      <AddOnThumb image={readStoredImage(a.image)} />
                      {a.name}
                    </span>
                  </TableCell>
                  <TableCell className="text-right text-[#6B685F] tabular-nums">{priceLabel(a)}</TableCell>
                  <TableCell className="text-[#6B685F]">{branchNames(a)}</TableCell>
                  <TableCell>
                    {a.couponApplicable ? (
                      <Badge className="bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]">Yes</Badge>
                    ) : (
                      <Badge variant="secondary">No</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {a.isActive ? (
                      <Badge className="bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]">Active</Badge>
                    ) : (
                      <Badge variant="secondary">Inactive</Badge>
                    )}
                  </TableCell>
                  <ActorCell name={a.createdByName} at={a.createdAt} />
                  <ActorCell name={a.updatedByName} at={a.updatedAt} />
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewTarget(a);
                      }}
                      aria-label={`View ${a.name}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEdit(a);
                      }}
                      aria-label={`Edit ${a.name}`}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && addOns.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-[13px] text-[#8A8598]">
                    No add-ons yet — add the first one.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <TablePagination pagination={pagination} label="add-ons" />
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit Add-on" : "Add Add-on"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 overflow-y-auto px-4">
            <div className="space-y-1.5">
              <Label htmlFor="addon-name" required>Name</Label>
              <Input
                id="addon-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Ball machine"
              />
            </div>
            <ImageUploadField
              label="Image"
              uploadUrl="/api/admin/add-ons/uploads"
              bucket={ADD_ON_IMAGE_TARGET.bucket}
              // Square: the Mini App and the list show it as a square thumbnail.
              aspect="1/1"
              sizeHint="600 × 600 px"
              image={form.image}
              setImage={(image) => setForm((f) => ({ ...f, image }))}
              onPendingChange={(delta) => setUploadsPending((n) => n + delta)}
            />
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="addon-price" required>Price (USD)</Label>
                <Input
                  id="addon-price"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: e.target.value })}
                />
              </div>
              {/* Per hour = price × qty × the booking's hours (2026-11-18). */}
              <div className="space-y-1.5">
                <Label required>Charge</Label>
                <Select
                  value={form.priceUnit}
                  onValueChange={(v) => v && setForm({ ...form, priceUnit: v as "booking" | "hour" })}
                  items={PRICE_UNIT_LABELS}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="booking">{PRICE_UNIT_LABELS.booking}</SelectItem>
                    <SelectItem value="hour">{PRICE_UNIT_LABELS.hour}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label required>Branches</Label>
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
                <Label htmlFor="addon-coupon" className="cursor-pointer">
                  Coupon can discount this add-on
                </Label>
                <p className="text-[11.5px] text-[#8A8598]">
                  {form.couponApplicable
                    ? "A promo code's discount includes this add-on."
                    : "Always charged at full price, even with a promo code."}
                </p>
              </div>
              <Switch
                id="addon-coupon"
                checked={form.couponApplicable}
                onCheckedChange={(checked) => setForm({ ...form, couponApplicable: checked })}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-[#E4E1DA] px-3 py-2.5">
              <div>
                <Label htmlFor="addon-active" className="cursor-pointer">
                  Active
                </Label>
                <p className="text-[11.5px] text-[#8A8598]">
                  {form.isActive ? "Offered on new bookings." : "Hidden from new bookings."}
                </p>
              </div>
              <Switch
                id="addon-active"
                checked={form.isActive}
                onCheckedChange={(checked) => setForm({ ...form, isActive: checked })}
              />
            </div>

            <InternalNoteField
              id="addon-internal-note"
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
            <AlertDialogTitle>Delete &ldquo;{deleteTarget?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops being offered on new bookings. Bookings that already have it keep it. You can restore it later
              from Deleted Items.
            </AlertDialogDescription>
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
        subtitle="Add-on"
        status={viewTarget ? addOnStatus(viewTarget) : null}
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? addOnFields(viewTarget) : []}
      />
    </div>
  );
}

/** 36px preview in the Name cell; a blank tile when the add-on has no image,
 *  so names stay aligned. */
function AddOnThumb({ image }: { image: StoredImage | null }) {
  return (
    <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-md border border-[#E4E1DA] bg-[#F4F2EC]">
      {image ? <Image src={image.url} alt="" fill unoptimized className="object-cover" /> : null}
    </span>
  );
}

function branchNames(a: AddOn): string {
  return a.branches.length ? map(a.branches, (b) => b.branch.name).join(", ") : "—";
}

function addOnFields(a: AddOn): ViewField[] {
  return [
    { label: "Name", value: a.name },
    { label: "Branches", value: branchNames(a) },
    { label: "Price", value: priceLabel(a), section: "Pricing" },
    { label: "Charge", value: PRICE_UNIT_LABELS[a.priceUnit], section: "Pricing" },
    { label: "Coupon discount", value: a.couponApplicable ? "Yes" : "No", section: "Pricing" },
    { label: "Internal Note", value: a.internalNote, wide: true },
    { label: "Created by", value: `${a.createdByName ?? "—"} · ${dateToShortDate(a.createdAt)}`, meta: true },
    { label: "Updated by", value: `${a.updatedByName ?? "—"} · ${dateToShortDate(a.updatedAt)}`, meta: true },
  ];
}

function addOnStatus(a: AddOn): ViewStatus {
  return a.isActive ? { label: "Active", tone: "positive" } : { label: "Inactive", tone: "neutral" };
}
