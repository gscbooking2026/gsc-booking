"use client";

import { useState } from "react";
import { map } from "lodash-es";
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
import { Textarea } from "@/components/ui/textarea";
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
import { ActorCell } from "../../_components/actor-cell";
import { InternalNoteField } from "../../_components/internal-note-field";
import { SortableHead, useTableSort } from "../../_components/table-sort";
import { TablePagination } from "../../_components/table-pagination";
import { RefreshBar } from "../../_components/refresh-bar";
import { useServerList } from "../../_components/use-server-list";
import { COLOR_STYLES } from "@/lib/core/news";
import { dateToShortDate } from "@/lib/time";
import { formatEnum } from "@/lib/format";

type NewsBanner = {
  id: string;
  title: string;
  body: string | null;
  branch: { id: string; name: string } | null;
  colorStyle: (typeof COLOR_STYLES)[number] | null;
  isLive: boolean;
  internalNote: string | null;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

type Branch = { id: string; name: string };

/** `GET /api/admin/news?limit=…` — one page plus the total. */
type NewsPage = {
  newsBanners: NewsBanner[];
  /** Every banner — what the pager pages through. */
  total: number;
};

const ALL_BRANCHES = "__all__";

const EMPTY_FORM = { title: "", body: "", branchId: ALL_BRANCHES, colorStyle: "plain" as (typeof COLOR_STYLES)[number], isLive: true, internalNote: "" };

/** Settings › News, paged by the server (2026-11-02) — see useServerList. No
 *  chips or search here, so only the sort is sent. */
export function NewsClient() {
  const sort = useTableSort({ key: "id", dir: "desc" });
  const filters = { sort: sort.sort.key, dir: sort.sort.dir };
  const { data, isLoading, mutate, pagination, refetching } = useServerList<NewsPage>(
    "/api/admin/news",
    filters,
    "Failed to load news banners.",
  );
  const { data: branchData } = useSWR<{ branches: Branch[] }>("/api/admin/branches", fetcher);
  const newsBanners = data?.newsBanners ?? [];
  const total = data?.total ?? 0;
  const branches = branchData?.branches ?? [];

  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<NewsBanner | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<NewsBanner | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewTarget, setViewTarget] = useState<NewsBanner | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  function openEdit(item: NewsBanner) {
    setEditing(item);
    setForm({
    internalNote: item.internalNote ?? "",
      title: item.title,
      body: item.body ?? "",
      branchId: item.branch?.id ?? ALL_BRANCHES,
      colorStyle: item.colorStyle ?? "plain",
      isLive: item.isLive,
    });
    setDrawerOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    const url = editing ? `/api/admin/news/${editing.id}` : "/api/admin/news";
    const method = editing ? "PATCH" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        internalNote: form.internalNote || null,
        title: form.title,
        body: form.body || null,
        branchId: form.branchId === ALL_BRANCHES ? null : form.branchId,
        colorStyle: form.colorStyle,
        isLive: form.isLive,
      }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success(editing ? "News banner updated." : "News banner created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/news/${deleteTarget.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("News banner deleted.");
    setDeleteTarget(null);
    mutate();
  }

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        {statusFilter === "deleted" ? null : (
          <p className="text-[13px] text-[#6B685F]">
            {isLoading ? <ListCountSkeleton /> : `${total} banner${total === 1 ? "" : "s"}`}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button onClick={openCreate} size="lg" variant="gradient" className="px-5">
            <Plus className="h-4 w-4" />
            Add Banner
          </Button>
        </div>
      </div>

      {/* No status enum on this list — the bar carries the All/Deleted pair. */}
      <ManageFilterBar chips={[]} status={statusFilter} onStatusChange={setStatusFilter} showDeleted />

      {statusFilter === "deleted" ? (
        <DeletedItemsPanel
          apiBase="/api/admin/news"
          dataKey="newsBanners"
          getLabel={(item: NewsBanner) => item.title}
          getDetail={(item: NewsBanner) => item.branch?.name ?? "All branches"}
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
                <SortableHead sort={sort} sortKey="title">Title</SortableHead>
                <SortableHead sort={sort} sortKey="branch">Branch</SortableHead>
                <SortableHead sort={sort} sortKey="status">Status</SortableHead>
                <SortableHead sort={sort} sortKey="createdAt" defaultDir="desc">Created By</SortableHead>
                <SortableHead sort={sort} sortKey="updatedAt" defaultDir="desc">Updated By</SortableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody className={refetching ? "opacity-60 transition-opacity duration-200" : "transition-opacity duration-200"}>
              {isLoading ? <TableSkeletonRows columns={7} /> : null}
              {map(newsBanners, (item) => (
                <TableRow key={item.id} className="cursor-pointer" onClick={() => setViewTarget(item)}>
                  <TableCell className="text-[#6B685F] tabular-nums">{item.id}</TableCell>
                  <TableCell className="font-medium">{item.title}</TableCell>
                  <TableCell className="text-[#6B685F]">{item.branch?.name ?? "All branches"}</TableCell>
                  <TableCell>
                    {item.isLive ? (
                      <Badge className="bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]">Live</Badge>
                    ) : (
                      <Badge variant="secondary">Draft</Badge>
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
                      aria-label={`View ${item.title}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={(e) => {
     e.stopPropagation();
     openEdit(item);
   }} aria-label={`Edit ${item.title}`}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && newsBanners.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-10 text-center text-[13px] text-[#8A8598]">
                    No news banners yet — add the first one.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <TablePagination pagination={pagination} label="banners" />
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit News Banner" : "Add News Banner"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="space-y-1.5">
              <Label htmlFor="news-title" required>Title</Label>
              <Input id="news-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="news-body">Body</Label>
              <Textarea
                id="news-body"
                value={form.body}
                onChange={(e) => setForm({ ...form, body: e.target.value })}
                rows={5}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Branch</Label>
              <Select
                value={form.branchId}
                onValueChange={(v) => v && setForm({ ...form, branchId: v })}
                items={{ [ALL_BRANCHES]: "All branches", ...Object.fromEntries(map(branches, (b) => [b.id, b.name])) }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_BRANCHES}>All branches</SelectItem>
                  {map(branches, (b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Color Style</Label>
              <Select
                value={form.colorStyle}
                onValueChange={(v) => v && setForm({ ...form, colorStyle: v as (typeof COLOR_STYLES)[number] })}
                items={Object.fromEntries(map(COLOR_STYLES, (c) => [c, formatEnum(c)]))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {map(COLOR_STYLES, (c) => (
                    <SelectItem key={c} value={c}>
                      {formatEnum(c)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-[#E4E1DA] px-3 py-2.5">
              <Label htmlFor="news-live" className="cursor-pointer">
                Live (visible on customer home)
              </Label>
              <Switch
                id="news-live"
                checked={form.isLive}
                onCheckedChange={(checked) => setForm({ ...form, isLive: checked })}
              />
            </div>
            <InternalNoteField
              id="news-internal-note"
              value={form.internalNote}
              onChange={(internalNote) => setForm({ ...form, internalNote })}
            />
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={saving || !form.title.trim()} variant="gradient">
              {saving ? "Saving…" : "Save"}
            </Button>
          </SheetFooter>
          {closeGuard.confirmDialog}
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &ldquo;{deleteTarget?.title}&rdquo;?</AlertDialogTitle>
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
        title={viewTarget?.title ?? ""}
        subtitle={viewTarget?.branch?.name ?? "All branches"}
        status={viewTarget ? newsStatus(viewTarget) : null}
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? newsFields(viewTarget) : []}
      />
    </div>
  );
}

function newsFields(item: NewsBanner): ViewField[] {
  return [
    { label: "Title", value: item.title },
    { label: "Branch", value: item.branch?.name ?? "All branches" },
    { label: "Colour style", value: item.colorStyle },
    { label: "Body", value: item.body, wide: true, section: "Message" },
    { label: "Internal Note", value: item.internalNote, wide: true },
    { label: "Created by", value: `${item.createdByName ?? "—"} · ${dateToShortDate(item.createdAt)}`, meta: true },
    { label: "Updated by", value: `${item.updatedByName ?? "—"} · ${dateToShortDate(item.updatedAt)}`, meta: true },
  ];
}

function newsStatus(item: NewsBanner): ViewStatus {
  return item.isLive ? { label: "Live", tone: "positive" } : { label: "Draft", tone: "neutral" };
}
