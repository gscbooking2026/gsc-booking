"use client";

import { useState } from "react";
import Image from "next/image";
import { map } from "lodash-es";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";
import { Eye, Plus, Pencil } from "lucide-react";
import {
  RecordViewDialog,
  type ViewField,
  type ViewStatus,
} from "../../_components/record-view-dialog";
import { useConfirmClose } from "../../_components/confirm-close";
import { DeletedItemsPanel } from "../../_components/deleted-items-panel";
import { ManageFilterBar } from "../../_components/manage-filter-bar";
import { ImageUploadField } from "../../_components/image-upload-field";
import { VideoUploadField } from "../../_components/video-upload-field";
import { RichTextEditor } from "../../_components/rich-text-editor";
import { createDrawerSession } from "../../_components/drawer-session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { DatePicker } from "@/components/ui/date-picker";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import {
  ANNOUNCEMENT_STATUS_LABEL,
  announcementStatus,
  toVenueMinute,
  type AnnouncementStatus,
} from "@/lib/announcements";
import {
  ANNOUNCEMENT_TARGET,
  readStoredImage,
  type StoredImage,
} from "@/lib/storage-images";
import { dateToShortDate, venueMinuteISO } from "@/lib/time";

const UPLOAD_URL = "/api/admin/announcements/uploads";
const VIDEO_UPLOAD_URL = "/api/admin/announcements/video-uploads";

/** A row as `GET /api/admin/announcements` sends it. */
type Announcement = {
  id: string;
  titleEn: string;
  titleKm: string | null;
  descriptionEn: string | null;
  descriptionKm: string | null;
  /** `{ name, url }`; null only on rows from before announcements had photos. */
  banner: unknown;
  /** Optional `{ name, url }` of an MP4. */
  video: unknown;
  validFrom: string | null;
  validTo: string | null;
  seqNo: number | null;
  isActive: boolean;
  internalNote: string | null;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

/** One page plus the total — what the pager pages through. */
type AnnouncementsPage = { announcements: Announcement[]; total: number };

const EMPTY_FORM = {
  banner: null as StoredImage | null,
  video: null as StoredImage | null,
  titleEn: "",
  titleKm: "",
  descriptionEn: "",
  descriptionKm: "",
  validFrom: "",
  validTo: "",
  seqNo: "",
  isActive: true,
  internalNote: "",
};

const STATUS_TONE: Record<AnnouncementStatus, ViewStatus["tone"]> = {
  showing: "positive",
  not_yet: "warning",
  ended: "neutral",
  off: "neutral",
};

const STATUS_BADGE: Record<ViewStatus["tone"], string> = {
  positive: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  warning: "bg-[#FCEFD8] text-[#B5731B] hover:bg-[#FCEFD8]",
  neutral: "bg-[#EFEDE7] text-[#6B685F] hover:bg-[#EFEDE7]",
};

function statusOf(item: Announcement): AnnouncementStatus {
  return announcementStatus(
    {
      isActive: item.isActive,
      validFrom: toVenueMinute(item.validFrom),
      validTo: toVenueMinute(item.validTo),
    },
    venueMinuteISO(),
  );
}

/** A venue date and time (`YYYY-MM-DDTHH:MM`) as the list reads it. */
const dayTime = (venueMinute: string) =>
  format(parseISO(venueMinute), "d MMM yyyy, HH:mm");

/** One side of the valid time, for its own list column. */
function validSide(value: string | null): string {
  const venueMinute = toVenueMinute(value);
  return venueMinute ? dayTime(venueMinute) : "No limit";
}

/** The valid time in one line (View dialog, Deleted list), in venue time.
 *  Both ends are included. */
function validText(item: Pick<Announcement, "validFrom" | "validTo">): string {
  const from = toVenueMinute(item.validFrom);
  const to = toVenueMinute(item.validTo);
  if (from && to) return `${dayTime(from)} → ${dayTime(to)}`;
  if (from) return `From ${dayTime(from)}`;
  if (to) return `Until ${dayTime(to)}`;
  return "No limit";
}

/** Settings › Announcements (2026-11-27, was News & Updates): what Mini App
 *  Home shows as cards under "Your Upcoming". Paged by the server like the
 *  other Settings lists — see useServerList. */
export function AnnouncementsClient() {
  const sort = useTableSort({ key: "id", dir: "desc" });
  const filters = { sort: sort.sort.key, dir: sort.sort.dir };
  const { data, isLoading, mutate, pagination, refetching } =
    useServerList<AnnouncementsPage>(
      "/api/admin/announcements",
      filters,
      "Failed to load announcements.",
    );
  const announcements = data?.announcements ?? [];
  const total = data?.total ?? 0;

  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [language, setLanguage] = useState("en");
  const [saving, setSaving] = useState(false);
  // Uploads still running in the drawer (banner or a photo in the text) —
  // Save waits for them. One that finishes after the drawer was reopened is
  // dropped (see drawer-session.ts).
  const [pendingUploads, setPendingUploads] = useState(0);
  const [drawerSession] = useState(createDrawerSession);
  const [openSession, setOpenSession] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState<Announcement | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewTarget, setViewTarget] = useState<Announcement | null>(null);

  function openDrawer(item: Announcement | null) {
    setOpenSession(drawerSession.open());
    setPendingUploads(0);
    setEditing(item);
    setLanguage("en");
    setForm(
      item
        ? {
            banner: readStoredImage(item.banner),
            video: readStoredImage(item.video),
            titleEn: item.titleEn,
            titleKm: item.titleKm ?? "",
            descriptionEn: item.descriptionEn ?? "",
            descriptionKm: item.descriptionKm ?? "",
            validFrom: toVenueMinute(item.validFrom) ?? "",
            validTo: toVenueMinute(item.validTo) ?? "",
            seqNo: item.seqNo == null ? "" : String(item.seqNo),
            isActive: item.isActive,
            internalNote: item.internalNote ?? "",
          }
        : EMPTY_FORM,
    );
    setDrawerOpen(true);
  }

  const onPendingChange = (delta: number) =>
    drawerSession.guard(openSession, () => setPendingUploads((n) => n + delta));

  // Optional: blank saves as no Seq no.
  const seqNo = form.seqNo.trim() === "" ? null : Number(form.seqNo);
  const seqNoValid = seqNo === null || (Number.isInteger(seqNo) && seqNo >= 0);
  // Both minutes count, so the same date and time twice is fine.
  const datesValid =
    !form.validFrom || !form.validTo || form.validTo >= form.validFrom;
  const canSave =
    !saving &&
    pendingUploads === 0 &&
    !!form.banner &&
    !!form.titleEn.trim() &&
    seqNoValid &&
    datesValid;

  async function handleSave() {
    if (!form.banner) return;
    setSaving(true);
    // A request that never lands (offline) must not leave Save stuck on
    // "Saving…" with the typed text unsaveable.
    const res = await fetch(
      editing
        ? `/api/admin/announcements/${editing.id}`
        : "/api/admin/announcements",
      {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          banner: form.banner,
          video: form.video,
          titleEn: form.titleEn,
          titleKm: form.titleKm || null,
          descriptionEn: form.descriptionEn || null,
          descriptionKm: form.descriptionKm || null,
          validFrom: form.validFrom || null,
          validTo: form.validTo || null,
          seqNo,
          isActive: form.isActive,
          internalNote: form.internalNote || null,
        }),
      },
    ).catch(() => null);
    setSaving(false);

    if (!res) {
      toast.error(
        "Couldn't reach the server. Check the connection and save again.",
      );
      return;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success(editing ? "Announcement updated." : "Announcement created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/announcements/${deleteTarget.id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("Announcement deleted.");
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
              `${total} announcement${total === 1 ? "" : "s"}`
            )}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            onClick={() => openDrawer(null)}
            size="lg"
            variant="gradient"
            className="px-5"
          >
            <Plus className="h-4 w-4" />
            Add Announcement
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
          apiBase="/api/admin/announcements"
          dataKey="announcements"
          getLabel={(item: Announcement) => item.titleEn}
          getDetail={(item: Announcement) => validText(item)}
          onRestored={mutate}
        />
      ) : (
        <div
          className="relative overflow-hidden rounded-xl border border-[#E4E1DA] bg-white"
          aria-busy={isLoading || refetching}
        >
          <RefreshBar active={refetching} className="absolute top-0 z-10" />
          {/* Fixed widths (user ask, 2026-11-27): Title takes what's left and
              cuts a long title short, so the other columns stay put. Below
              1210px the table scrolls sideways instead of squeezing Title. */}
          <Table className="min-w-[1210px] table-fixed">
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
                <SortableHead sort={sort} sortKey="title" className="w-[220px]">
                  Title
                </SortableHead>
                <TableHead className="w-[165px]">Valid From</TableHead>
                <TableHead className="w-[165px]">Valid To</TableHead>
                <SortableHead sort={sort} sortKey="seqNo" className="w-[90px]">
                  Seq no
                </SortableHead>
                <TableHead className="w-[100px]">Status</TableHead>
                <SortableHead
                  sort={sort}
                  sortKey="createdAt"
                  defaultDir="desc"
                  className="w-[170px]"
                >
                  Created By
                </SortableHead>
                <SortableHead
                  sort={sort}
                  sortKey="updatedAt"
                  defaultDir="desc"
                  className="w-[170px]"
                >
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
              {isLoading ? <TableSkeletonRows columns={9} /> : null}
              {map(announcements, (item) => {
                const banner = readStoredImage(item.banner);
                const status = statusOf(item);
                return (
                  <TableRow
                    key={item.id}
                    className="cursor-pointer"
                    onClick={() => setViewTarget(item)}
                  >
                    <TableCell className="text-[#6B685F] tabular-nums">
                      {item.id}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="relative h-9 w-16 shrink-0 overflow-hidden rounded-md border border-[#E4E1DA] bg-[#F1EFEA]">
                          {banner ? (
                            <Image
                              src={banner.url}
                              alt=""
                              fill
                              unoptimized
                              className="object-cover"
                            />
                          ) : null}
                        </div>
                        <span
                          className="min-w-0 truncate font-medium"
                          title={item.titleEn}
                        >
                          {item.titleEn}
                        </span>
                      </div>
                    </TableCell>
                    {/* Two columns named like the form's fields (user ask, 2026-11-28);
                        a blank side has no limit. */}
                    <TableCell className="whitespace-nowrap text-[#6B685F]">
                      {validSide(item.validFrom)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[#6B685F]">
                      {validSide(item.validTo)}
                    </TableCell>
                    <TableCell className="text-[#6B685F] tabular-nums">
                      {item.seqNo ?? "—"}
                    </TableCell>
                    <TableCell>
                      <Badge className={STATUS_BADGE[STATUS_TONE[status]]}>
                        {ANNOUNCEMENT_STATUS_LABEL[status]}
                      </Badge>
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
                        aria-label={`View ${item.titleEn}`}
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
                        aria-label={`Edit ${item.titleEn}`}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
              {!isLoading && announcements.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={9}
                    className="py-10 text-center text-[13px] text-[#8A8598]"
                  >
                    No announcements yet — add the first one.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <TablePagination pagination={pagination} label="announcements" />
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        {/* Wider than the other Settings drawers: the description editor needs the room. */}
        <SheetContent className="data-[side=right]:sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>
              {editing ? "Edit Announcement" : "Add Announcement"}
            </SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <ImageUploadField
              label="Banner"
              required
              uploadUrl={UPLOAD_URL}
              bucket={ANNOUNCEMENT_TARGET.bucket}
              aspect="16/9"
              sizeHint="1290 × 720 px"
              image={form.banner}
              setImage={(banner) =>
                drawerSession.guard(openSession, () =>
                  setForm((f) => ({ ...f, banner })),
                )
              }
              onPendingChange={onPendingChange}
            />

            <VideoUploadField
              label="Video (optional)"
              uploadUrl={VIDEO_UPLOAD_URL}
              bucket={ANNOUNCEMENT_TARGET.bucket}
              video={form.video}
              setVideo={(video) =>
                drawerSession.guard(openSession, () =>
                  setForm((f) => ({ ...f, video })),
                )
              }
              onPendingChange={onPendingChange}
            />

            {/* Both panels stay mounted, so switching language keeps what was typed. */}
            <Tabs
              value={language}
              onValueChange={(value) => setLanguage(String(value))}
            >
              <TabsList>
                <TabsTrigger value="en">English</TabsTrigger>
                <TabsTrigger value="km">Khmer</TabsTrigger>
              </TabsList>
              <TabsContent value="en" keepMounted className="space-y-4 pt-2">
                <div className="space-y-1.5">
                  <Label htmlFor="announcement-title-en" required>
                    Title
                  </Label>
                  <Input
                    id="announcement-title-en"
                    value={form.titleEn}
                    maxLength={255}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, titleEn: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="announcement-description-en">
                    Description
                  </Label>
                  <RichTextEditor
                    key={`en-${openSession}`}
                    id="announcement-description-en"
                    value={form.descriptionEn}
                    onChange={(descriptionEn) =>
                      setForm((f) => ({ ...f, descriptionEn }))
                    }
                    uploadUrl={UPLOAD_URL}
                    bucket={ANNOUNCEMENT_TARGET.bucket}
                    onPendingChange={onPendingChange}
                  />
                </div>
              </TabsContent>
              <TabsContent value="km" keepMounted className="space-y-4 pt-2">
                <p className="text-[11.5px] text-[#8A8598]">
                  Optional. Customers reading in Khmer see the English text
                  wherever this is left blank.
                </p>
                <div className="space-y-1.5">
                  <Label htmlFor="announcement-title-km">Title</Label>
                  <Input
                    id="announcement-title-km"
                    lang="km"
                    value={form.titleKm}
                    maxLength={255}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, titleKm: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-1.5" lang="km">
                  <Label htmlFor="announcement-description-km">
                    Description
                  </Label>
                  <RichTextEditor
                    key={`km-${openSession}`}
                    id="announcement-description-km"
                    value={form.descriptionKm}
                    onChange={(descriptionKm) =>
                      setForm((f) => ({ ...f, descriptionKm }))
                    }
                    uploadUrl={UPLOAD_URL}
                    bucket={ANNOUNCEMENT_TARGET.bucket}
                    onPendingChange={onPendingChange}
                  />
                </div>
              </TabsContent>
            </Tabs>

            <div className="space-y-1.5">
              {/* One under the other: date, time and Clear don't fit twice
                  across the drawer. */}
              <div className="space-y-4">
                <ValidTimeField
                  id="announcement-valid-from"
                  label="Valid from"
                  defaultTime="00:00"
                  value={form.validFrom}
                  onChange={(validFrom) =>
                    setForm((f) => ({ ...f, validFrom }))
                  }
                />
                <ValidTimeField
                  id="announcement-valid-to"
                  label="Valid to"
                  defaultTime="23:59"
                  value={form.validTo}
                  onChange={(validTo) => setForm((f) => ({ ...f, validTo }))}
                />
              </div>
              {datesValid ? (
                <p className="text-[11.5px] text-[#8A8598]">
                  Shown on Home from the first date and time through the last,
                  in venue time. Leave blank for no limit.
                </p>
              ) : (
                <p className="text-[11.5px] text-destructive">
                  Valid to can&rsquo;t be before Valid from.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="announcement-seq-no">Seq no</Label>
              <Input
                id="announcement-seq-no"
                type="number"
                min={0}
                step={1}
                value={form.seqNo}
                onChange={(e) =>
                  setForm((f) => ({ ...f, seqNo: e.target.value }))
                }
              />
              <p className="text-[11.5px] text-[#8A8598]">
                Lower numbers show first on Home. Leave blank to show after the
                numbered ones, newest first.
              </p>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-[#E4E1DA] px-3 py-2.5">
              <Label htmlFor="announcement-active" className="cursor-pointer">
                Active (shown on customer home)
              </Label>
              <Switch
                id="announcement-active"
                checked={form.isActive}
                onCheckedChange={(isActive) =>
                  setForm((f) => ({ ...f, isActive }))
                }
              />
            </div>
            <InternalNoteField
              id="announcement-internal-note"
              value={form.internalNote}
              onChange={(internalNote) =>
                setForm((f) => ({ ...f, internalNote }))
              }
            />
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={!canSave} variant="gradient">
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
              Delete &ldquo;{deleteTarget?.titleEn}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              You can restore it later from Deleted Items.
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
        title={viewTarget?.titleEn ?? ""}
        subtitle={viewTarget ? validText(viewTarget) : null}
        status={viewTarget ? viewStatus(viewTarget) : null}
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? announcementFields(viewTarget) : []}
      />
    </div>
  );
}

/**
 * One optional date and time (2026-11-28), in venue time: the shared date
 * picker, a time box beside it, and a way back to blank. `value` is
 * `YYYY-MM-DDTHH:MM`, or "" for no limit. Picking a date fills the time with
 * `defaultTime` — 00:00 for Valid from, 23:59 for Valid to — so staff who
 * only care about the day get the whole day.
 */
function ValidTimeField({
  id,
  label,
  defaultTime,
  value,
  onChange,
}: {
  id: string;
  label: string;
  defaultTime: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const date = value.slice(0, 10);
  const time = value.slice(11);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <DatePicker
          value={date}
          onChange={(picked) =>
            onChange(picked ? `${picked}T${time || defaultTime}` : "")
          }
          placeholder="No limit"
          className="w-full min-w-0 flex-1"
        />
        <Input
          id={id}
          type="time"
          aria-label={`${label} time`}
          className="w-[130px] shrink-0"
          disabled={!date}
          value={time}
          // A cleared time box goes back to the default rather than saving
          // a date with no time.
          onChange={(e) => onChange(`${date}T${e.target.value || defaultTime}`)}
        />
        {value ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onChange("")}
          >
            Clear
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** A saved description, shown as customers see it. Safe to render as is: the
 *  server cleaned it on save (lib/rich-text.ts). */
function description(html: string | null, lang: "en" | "km") {
  // Null, not an empty element, so the dialog can say "Not set".
  return html ? (
    <div
      lang={lang}
      className="rich-text"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  ) : null;
}

function announcementFields(item: Announcement): ViewField[] {
  const banner = readStoredImage(item.banner);
  const video = readStoredImage(item.video);
  return [
    {
      label: "Banner",
      value: banner ? (
        <Image
          src={banner.url}
          alt={banner.name}
          width={0}
          height={0}
          unoptimized
          className="h-auto max-h-64 w-auto max-w-full rounded-lg border border-[#E4E1DA] object-contain"
        />
      ) : null,
      wide: true,
    },
    {
      label: "Video",
      value: video ? (
        <video
          src={video.url}
          controls
          playsInline
          preload="metadata"
          className="max-h-64 w-full rounded-lg border border-[#E4E1DA] bg-black object-contain"
        />
      ) : null,
      wide: true,
    },
    { label: "Valid", value: validText(item) },
    { label: "Seq no", value: item.seqNo },
    { label: "Title", value: item.titleEn, wide: true, section: "English" },
    {
      label: "Description",
      value: description(item.descriptionEn, "en"),
      wide: true,
      section: "English",
    },
    {
      label: "Title",
      value: item.titleKm ? <span lang="km">{item.titleKm}</span> : null,
      wide: true,
      section: "Khmer",
    },
    {
      label: "Description",
      value: description(item.descriptionKm, "km"),
      wide: true,
      section: "Khmer",
    },
    {
      label: "Internal Note",
      value: item.internalNote,
      wide: true,
      section: "Staff",
    },
    {
      label: "Created by",
      value: `${item.createdByName ?? "—"} · ${dateToShortDate(item.createdAt)}`,
      meta: true,
    },
    {
      label: "Updated by",
      value: `${item.updatedByName ?? "—"} · ${dateToShortDate(item.updatedAt)}`,
      meta: true,
    },
  ];
}

function viewStatus(item: Announcement): ViewStatus {
  const status = statusOf(item);
  return {
    label: ANNOUNCEMENT_STATUS_LABEL[status],
    tone: STATUS_TONE[status],
  };
}
