"use client";

import { useState } from "react";
import { map } from "lodash-es";
import { toast } from "sonner";
import { Eye, Plus, Pencil, Send } from "lucide-react";
import {
  RecordViewDialog,
  type ViewField,
  type ViewStatus,
} from "../../_components/record-view-dialog";
import { useConfirmClose } from "../../_components/confirm-close";
import { DeletedItemsPanel } from "../../_components/deleted-items-panel";
import { ManageFilterBar } from "../../_components/manage-filter-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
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
import {
  TableSkeletonRows,
  ListCountSkeleton,
} from "../../_components/table-skeleton";
import { ActorCell } from "../../_components/actor-cell";
import { InternalNoteField } from "../../_components/internal-note-field";
import { SortableHead, useTableSort } from "../../_components/table-sort";
import { TablePagination } from "../../_components/table-pagination";
import { RefreshBar } from "../../_components/refresh-bar";
import { useServerList } from "../../_components/use-server-list";
import { dateToHHMM, dateToShortDate, hhmmTo12Hour } from "@/lib/time";
import Image from "next/image";
import { BRANCH_BANNER_TARGET, type StoredImage } from "@/lib/storage-images";
import { ImageUploadField } from "../../_components/image-upload-field";
import { createDrawerSession } from "../../_components/drawer-session";

type Branch = {
  id: string;
  name: string;
  address: string | null;
  openHour: string;
  closeHour: string;
  isActive: boolean;
  internalNote: string | null;
  bookingUpdateChatId: string | null;
  banner: StoredImage | null;
  addOnsEnabled: boolean;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
  _count: { courts: number };
};

/** `GET /api/admin/branches?limit=…` — one page plus the total. */
type BranchPage = {
  branches: Branch[];
  /** Every branch — what the pager pages through. */
  total: number;
  /** Every branch, unfiltered. */
  overall: number;
};

const EMPTY_FORM = {
  name: "",
  address: "",
  openHour: "06:00",
  closeHour: "23:00",
  bookingUpdateChatId: "",
  internalNote: "",
  banner: null as StoredImage | null,
  addOnsEnabled: true,
};

/** Settings › Branches, paged by the server (2026-11-02) — see useServerList. */
export function BranchesClient() {
  const sort = useTableSort({ key: "id", dir: "desc" });
  // No chips and no search on this list, so only the sort goes along. The
  // Deleted chip shows its own panel and never reaches this request.
  const filters = { sort: sort.sort.key, dir: sort.sort.dir };
  const { data, isLoading, mutate, pagination, refetching } = useServerList<BranchPage>(
    "/api/admin/branches",
    filters,
    "Failed to load branches.",
  );
  const branches = data?.branches ?? [];
  const total = data?.total ?? 0;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<Branch | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  // Banner upload still running in the drawer — Save waits for it.
  const [pendingUploads, setPendingUploads] = useState(0);
  // Each opening of the drawer gets its own id; an upload that finishes after
  // staff moved on to another opening is dropped (see drawer-session.ts).
  const [drawerSession] = useState(createDrawerSession);
  const [openSession, setOpenSession] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState<Branch | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewTarget, setViewTarget] = useState<Branch | null>(null);

  function openCreate() {
    setOpenSession(drawerSession.open());
    setPendingUploads(0);
    setEditing(null);
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  function openEdit(branch: Branch) {
    setOpenSession(drawerSession.open());
    setPendingUploads(0);
    setEditing(branch);
    setForm({
      internalNote: branch.internalNote ?? "",
      name: branch.name,
      address: branch.address ?? "",
      openHour: dateToHHMM(branch.openHour),
      closeHour: dateToHHMM(branch.closeHour),
      bookingUpdateChatId: branch.bookingUpdateChatId ?? "",
      banner: branch.banner ?? null,
      addOnsEnabled: branch.addOnsEnabled,
    });
    setDrawerOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    const url = editing
      ? `/api/admin/branches/${editing.id}`
      : "/api/admin/branches";
    const method = editing ? "PATCH" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, address: form.address || null }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success(editing ? "Branch updated." : "Branch created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/branches/${deleteTarget.id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("Branch deleted.");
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
            ) : (
              `${total} branch${total === 1 ? "" : "es"}`
            )}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            onClick={openCreate}
            size="lg"
            variant="gradient"
            className="px-5"
          >
            <Plus className="h-4 w-4" />
            Add Branch
          </Button>
        </div>
      </div>

      {/* No status enum on this list — the bar carries the All/Deleted pair. */}
      <ManageFilterBar
        chips={[]}
        status={statusFilter}
        onStatusChange={setStatusFilter}
        showDeleted
      />

      {statusFilter === "deleted" ? (
        <DeletedItemsPanel
          apiBase="/api/admin/branches"
          dataKey="branches"
          getLabel={(b: Branch) => b.name}
          getDetail={(b: Branch) => b.address}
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
                <SortableHead
                  sort={sort}
                  sortKey="id"
                  defaultDir="desc"
                  className="w-[70px]"
                >
                  ID
                </SortableHead>
                <SortableHead sort={sort} sortKey="name">
                  Name
                </SortableHead>
                <SortableHead sort={sort} sortKey="address">
                  Address
                </SortableHead>
                <SortableHead sort={sort} sortKey="openHour">
                  Hours
                </SortableHead>
                <SortableHead sort={sort} sortKey="courts" defaultDir="desc">
                  Courts
                </SortableHead>
                <SortableHead sort={sort} sortKey="createdAt" defaultDir="desc">
                  Created By
                </SortableHead>
                <SortableHead sort={sort} sortKey="updatedAt" defaultDir="desc">
                  Updated By
                </SortableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody
              className={
                refetching
                  ? "opacity-60 transition-opacity duration-200"
                  : "transition-opacity duration-200"
              }
            >
              {isLoading ? <TableSkeletonRows columns={8} /> : null}
              {map(branches, (b) => (
                <TableRow
                  key={b.id}
                  className="cursor-pointer"
                  onClick={() => setViewTarget(b)}
                >
                  <TableCell className="text-[#6B685F] tabular-nums">
                    {b.id}
                  </TableCell>
                  <TableCell className="font-medium">{b.name}</TableCell>
                  <TableCell className="text-[#6B685F]">
                    {b.address ?? "—"}
                  </TableCell>
                  <TableCell className="text-[#6B685F]">
                    {dateToHHMM(b.openHour)} – {dateToHHMM(b.closeHour)}
                  </TableCell>
                  <TableCell className="text-[#6B685F]">
                    {b._count.courts}
                  </TableCell>
                  <ActorCell name={b.createdByName} at={b.createdAt} />
                  <ActorCell name={b.updatedByName} at={b.updatedAt} />
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewTarget(b);
                      }}
                      aria-label={`View ${b.name}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEdit(b);
                      }}
                      aria-label={`Edit ${b.name}`}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && branches.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={9}
                    className="py-10 text-center text-[13px] text-[#8A8598]"
                  >
                    No branches yet — add the first one.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <TablePagination pagination={pagination} label="branches" />
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit Branch" : "Add Branch"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="space-y-1.5">
              <Label htmlFor="branch-name" required>
                Name
              </Label>
              <Input
                id="branch-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="branch-address">Address</Label>
              <Textarea
                id="branch-address"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                rows={2}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="branch-open" required>
                  Opens
                </Label>
                <Input
                  id="branch-open"
                  type="time"
                  value={form.openHour}
                  onChange={(e) =>
                    setForm({ ...form, openHour: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="branch-close" required>
                  Closes
                </Label>
                <Input
                  id="branch-close"
                  type="time"
                  value={form.closeHour}
                  onChange={(e) =>
                    setForm({ ...form, closeHour: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="branch-chat-id">
                Booking Update Telegram Chat ID
              </Label>
              <Input
                id="branch-chat-id"
                value={form.bookingUpdateChatId}
                onChange={(e) =>
                  setForm({ ...form, bookingUpdateChatId: e.target.value })
                }
                placeholder="-100123456789"
              />
            </div>
            <ImageUploadField
              label="Banner"
              uploadUrl="/api/admin/branches/uploads"
              bucket={BRANCH_BANNER_TARGET.bucket}
              aspect="3/2"
              sizeHint="600 × 400 px"
              image={form.banner}
              setImage={(banner) =>
                drawerSession.guard(openSession, () => setForm((f) => ({ ...f, banner })))
              }
              onPendingChange={(delta) =>
                drawerSession.guard(openSession, () => setPendingUploads((n) => n + delta))
              }
            />
            <div className="flex items-center justify-between rounded-lg border border-[#E4E1DA] px-3 py-2.5">
              <div>
                <Label htmlFor="branch-add-ons" className="cursor-pointer">
                  Offer add-ons
                </Label>
                <p className="text-[11.5px] text-[#8A8598]">
                  {form.addOnsEnabled
                    ? "Customers can pick this branch's add-ons when booking."
                    : "No add-ons here — the Mini App skips the Add-ons step."}
                </p>
              </div>
              <Switch
                id="branch-add-ons"
                checked={form.addOnsEnabled}
                onCheckedChange={(checked) => setForm({ ...form, addOnsEnabled: checked })}
              />
            </div>
            <InternalNoteField
              id="branch-internal-note"
              value={form.internalNote}
              onChange={(internalNote) => setForm({ ...form, internalNote })}
            />
          </div>
          <SheetFooter>
            <Button
              onClick={handleSave}
              disabled={
                saving ||
                pendingUploads > 0 ||
                !form.name.trim() ||
                !form.openHour ||
                !form.closeHour
              }
              variant="gradient"
            >
              {saving ? "Saving…" : pendingUploads > 0 ? "Uploading…" : "Save"}
            </Button>
          </SheetFooter>
          {closeGuard.confirmDialog}
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete &ldquo;{deleteTarget?.name}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget && deleteTarget._count.courts > 0
                ? `This branch has ${deleteTarget._count.courts} court(s) and can't be deleted until they're reassigned.`
                : "You can restore it later from Deleted Items."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={!!deleteTarget && deleteTarget._count.courts > 0}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <RecordViewDialog
        open={!!viewTarget}
        onOpenChange={(open) => !open && setViewTarget(null)}
        title={viewTarget?.name ?? ""}
        subtitle="Branch"
        status={viewTarget ? branchStatus(viewTarget) : null}
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? branchFields(viewTarget) : []}
      />
    </div>
  );
}

function branchFields(b: Branch): ViewField[] {
  return [
    { label: "Name", value: b.name },
    { label: "Courts", value: b._count.courts },
    {
      label: "Opens",
      value: hhmmTo12Hour(dateToHHMM(b.openHour)),
      section: "Opening Hours",
    },
    {
      label: "Closes",
      value: hhmmTo12Hour(dateToHHMM(b.closeHour)),
      section: "Opening Hours",
    },
    { label: "Address", value: b.address, wide: true, section: "Location" },
    {
      label: "Banner",
      value: b.banner ? (
        // Its own shape, never stretched or cropped: natural size, capped at
        // the dialog's width and 256px tall.
        <Image
          src={b.banner.url}
          alt={b.banner.name}
          width={0}
          height={0}
          unoptimized
          className="h-auto max-h-64 w-auto max-w-full rounded-lg border border-[#E4E1DA] object-contain"
        />
      ) : null,
      wide: true,
      section: "Banner",
    },
    {
      label: "Booking Update Chat ID",
      value: b.bookingUpdateChatId ? <ChatIdWithTest branch={b} /> : null,
      wide: true,
      section: "Telegram",
    },
    { label: "Add-ons", value: b.addOnsEnabled ? "Offered" : "Off" },
    { label: "Internal Note", value: b.internalNote, wide: true },
    {
      label: "Created by",
      value: `${b.createdByName ?? "—"} · ${dateToShortDate(b.createdAt)}`,
      meta: true,
    },
    {
      label: "Updated by",
      value: `${b.updatedByName ?? "—"} · ${dateToShortDate(b.updatedAt)}`,
      meta: true,
    },
  ];
}

/** The saved chat id with "Send test" (2026-10-22): posts a test message
 *  there so staff can see the bot reaches the group before a real booking. */
function ChatIdWithTest({ branch }: { branch: Branch }) {
  const [sending, setSending] = useState(false);

  async function sendTest() {
    setSending(true);
    try {
      const res = await fetch(`/api/admin/branches/${branch.id}/test-notice`, {
        method: "POST",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(body.error ?? "Failed to send the test message.");
        return;
      }
      toast.success("Test message sent — check the Telegram group.");
    } catch {
      toast.error("Failed to send the test message.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="tabular-nums">{branch.bookingUpdateChatId}</span>
      <Button variant="outline" size="sm" onClick={sendTest} disabled={sending}>
        <Send className="h-4 w-4" />
        {sending ? "Sending…" : "Send test"}
      </Button>
    </div>
  );
}

function branchStatus(b: Branch): ViewStatus {
  return b.isActive
    ? { label: "Active", tone: "positive" }
    : { label: "Inactive", tone: "neutral" };
}
