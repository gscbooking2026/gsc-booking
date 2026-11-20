"use client";

import { useState } from "react";
import Image from "next/image";
import { map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Eye, Plus, Pencil } from "lucide-react";
import { RecordViewDialog, type ViewField, type ViewStatus } from "../../_components/record-view-dialog";
import { useConfirmClose } from "../../_components/confirm-close";
import { DeletedItemsPanel } from "../../_components/deleted-items-panel";
import { ManageFilterBar } from "../../_components/manage-filter-bar";
import { ImageUploadField } from "../../_components/image-upload-field";
import { createDrawerSession } from "../../_components/drawer-session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from "@/components/ui/sheet";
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
import { ActorCell } from "../../_components/actor-cell";
import { HOME_BANNER_TARGET, type StoredImage } from "@/lib/storage-images";
import { dateToShortDate } from "@/lib/time";

type HomeBanner = {
  id: string;
  image: StoredImage;
  seqNo: number | null;
  isActive: boolean;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

const EMPTY_FORM = { image: null as StoredImage | null, seqNo: "", isActive: true };

/** Settings › Banners (2026-11-20): the photos Mini App Home's hero rotates,
 *  in Seq no order (lowest first, blanks last). A short list, so unpaged and not sortable — the
 *  table reads in the order customers see. */
export function BannersClient() {
  const { data, isLoading, mutate } = useSWR<{ homeBanners: HomeBanner[] }>("/api/admin/banners", fetcher, {
    onError: () => toast.error("Failed to load banners."),
  });
  const banners = data?.homeBanners ?? [];

  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<HomeBanner | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  // Upload still running in the drawer — Save waits for it. An upload that
  // finishes after the drawer was reopened is dropped (see drawer-session.ts).
  const [pendingUploads, setPendingUploads] = useState(0);
  const [drawerSession] = useState(createDrawerSession);
  const [openSession, setOpenSession] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState<HomeBanner | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewTarget, setViewTarget] = useState<HomeBanner | null>(null);

  function openDrawer(item: HomeBanner | null) {
    setOpenSession(drawerSession.open());
    setPendingUploads(0);
    setEditing(item);
    setForm(
      item ? { image: item.image, seqNo: item.seqNo == null ? "" : String(item.seqNo), isActive: item.isActive } : EMPTY_FORM,
    );
    setDrawerOpen(true);
  }

  // Optional: blank saves as no Seq no.
  const seqNo = form.seqNo.trim() === "" ? null : Number(form.seqNo);
  const seqNoValid = seqNo === null || (Number.isInteger(seqNo) && seqNo >= 0);

  async function handleSave() {
    if (!form.image) return;
    setSaving(true);
    const res = await fetch(editing ? `/api/admin/banners/${editing.id}` : "/api/admin/banners", {
      method: editing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: form.image, seqNo, isActive: form.isActive }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success(editing ? "Banner updated." : "Banner created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/banners/${deleteTarget.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("Banner deleted.");
    setDeleteTarget(null);
    mutate();
  }

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        {statusFilter === "deleted" ? null : (
          <p className="text-[13px] text-[#6B685F]">
            {isLoading ? <ListCountSkeleton /> : `${banners.length} banner${banners.length === 1 ? "" : "s"}`}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button onClick={() => openDrawer(null)} size="lg" variant="gradient" className="px-5">
            <Plus className="h-4 w-4" />
            Add Banner
          </Button>
        </div>
      </div>

      <ManageFilterBar chips={[]} status={statusFilter} onStatusChange={setStatusFilter} showDeleted />

      {statusFilter === "deleted" ? (
        <DeletedItemsPanel
          apiBase="/api/admin/banners"
          dataKey="homeBanners"
          getLabel={(item: HomeBanner) => item.image.name}
          getDetail={(item: HomeBanner) => (item.seqNo == null ? null : `Seq no ${item.seqNo}`)}
          onRestored={mutate}
        />
      ) : (
        <div className="relative overflow-hidden rounded-xl border border-[#E4E1DA] bg-white" aria-busy={isLoading}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[70px]">ID</TableHead>
                <TableHead>Image</TableHead>
                <TableHead>Seq no</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created By</TableHead>
                <TableHead>Updated By</TableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? <TableSkeletonRows columns={7} /> : null}
              {map(banners, (item) => (
                <TableRow key={item.id} className="cursor-pointer" onClick={() => setViewTarget(item)}>
                  <TableCell className="text-[#6B685F] tabular-nums">{item.id}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <div className="relative h-9 w-16 shrink-0 overflow-hidden rounded-md border border-[#E4E1DA]">
                        <Image src={item.image.url} alt="" fill unoptimized className="object-cover" />
                      </div>
                      <span className="truncate font-medium">{item.image.name}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-[#6B685F] tabular-nums">{item.seqNo ?? "—"}</TableCell>
                  <TableCell>
                    {item.isActive ? (
                      <Badge className="bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]">Active</Badge>
                    ) : (
                      <Badge variant="secondary">Inactive</Badge>
                    )}
                  </TableCell>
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
                      aria-label={`View ${item.image.name}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        openDrawer(item);
                      }}
                      aria-label={`Edit ${item.image.name}`}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && banners.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-10 text-center text-[13px] text-[#8A8598]">
                    No banners yet — Home shows the default photo until you add one.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit Banner" : "Add Banner"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <ImageUploadField
              label="Image"
              required
              uploadUrl="/api/admin/banners/uploads"
              bucket={HOME_BANNER_TARGET.bucket}
              aspect="16/9"
              sizeHint="1290 × 720 px"
              image={form.image}
              setImage={(image) => drawerSession.guard(openSession, () => setForm((f) => ({ ...f, image })))}
              onPendingChange={(delta) =>
                drawerSession.guard(openSession, () => setPendingUploads((n) => n + delta))
              }
            />
            <div className="space-y-1.5">
              <Label htmlFor="banner-seq-no">
                Seq no
              </Label>
              <Input
                id="banner-seq-no"
                type="number"
                min={0}
                step={1}
                value={form.seqNo}
                onChange={(e) => setForm({ ...form, seqNo: e.target.value })}
              />
              <p className="text-[11.5px] text-[#8A8598]">Lower numbers show first on Home. Leave blank to show after the numbered ones.</p>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-[#E4E1DA] px-3 py-2.5">
              <Label htmlFor="banner-active" className="cursor-pointer">
                Active (shown on customer home)
              </Label>
              <Switch
                id="banner-active"
                checked={form.isActive}
                onCheckedChange={(checked) => setForm({ ...form, isActive: checked })}
              />
            </div>
          </div>
          <SheetFooter>
            <Button
              onClick={handleSave}
              disabled={saving || pendingUploads > 0 || !form.image || !seqNoValid}
              variant="gradient"
            >
              {saving ? "Saving…" : pendingUploads > 0 ? "Uploading…" : "Save"}
            </Button>
          </SheetFooter>
          {closeGuard.confirmDialog}
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            {/* File names often have no spaces — let them wrap anywhere. */}
            <AlertDialogTitle className="wrap-anywhere">Delete &ldquo;{deleteTarget?.image.name}&rdquo;?</AlertDialogTitle>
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
        title={<span className="wrap-anywhere">{viewTarget?.image.name ?? ""}</span>}
        subtitle="Banner"
        status={viewTarget ? bannerStatus(viewTarget) : null}
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? bannerFields(viewTarget) : []}
      />
    </div>
  );
}

function bannerFields(item: HomeBanner): ViewField[] {
  return [
    {
      label: "Image",
      value: (
        <Image
          src={item.image.url}
          alt={item.image.name}
          width={0}
          height={0}
          unoptimized
          className="h-auto max-h-64 w-auto max-w-full rounded-lg border border-[#E4E1DA] object-contain"
        />
      ),
      wide: true,
    },
    { label: "Seq no", value: item.seqNo },
    { label: "Created by", value: `${item.createdByName ?? "—"} · ${dateToShortDate(item.createdAt)}`, meta: true },
    { label: "Updated by", value: `${item.updatedByName ?? "—"} · ${dateToShortDate(item.updatedAt)}`, meta: true },
  ];
}

function bannerStatus(item: HomeBanner): ViewStatus {
  return item.isActive ? { label: "Active", tone: "positive" } : { label: "Inactive", tone: "neutral" };
}
