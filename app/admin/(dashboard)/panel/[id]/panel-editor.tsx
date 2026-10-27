"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { filter, includes, isEqual, map, without } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import Sortable from "sortablejs";
import {
  ArrowLeft,
  ChevronRight,
  GripVertical,
  MonitorPlay,
  Trash2,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { cn } from "@/lib/utils";
import { BrandLoader } from "../../_components/brand-loader";
import { useConfirmClose } from "../../_components/confirm-close";
import {
  type BranchCourt,
  type Panel,
  COLUMNS_MIN,
  columnsError,
} from "../shared";

/** `columns` is kept as typed so the Columns field can be cleared mid-edit; it's
 *  saved as a number. */
type Draft = { name: string; columns: string; courtIds: string[] };

function draftOf(panel: Panel): Draft {
  return {
    name: panel.name,
    columns: String(panel.columns),
    courtIds: map(panel.courts, "id"),
  };
}

function nameError(name: string) {
  const trimmed = name.trim();
  if (!trimmed) return "Name is required";
  if (trimmed.length > 40) return "Name must be 40 characters or fewer";
  return null;
}

/** "Badminton Court 2" before "Badminton Court 10" — branch order is by code. */
const byCode = (a: BranchCourt, b: BranchCourt) =>
  a.code.localeCompare(b.code, undefined, { numeric: true });

/**
 * The panel page, inside the dashboard like any other: a settings card (name,
 * columns, branch) over two shared lists — the branch's other courts on the left,
 * the panel's courts in live order on the right. Everything is a local draft until
 * Save; the live screen keeps showing the saved panel until then.
 */
export function PanelEditor({ id }: { id: string }) {
  const router = useRouter();
  const panelKey = `/api/admin/panels/${id}`;
  const {
    data,
    error: loadError,
    mutate,
  } = useSWR<{ panel: Panel }>(panelKey, fetcher);
  const { data: courtData } = useSWR<{ courts: BranchCourt[] }>(
    "/api/admin/courts",
    fetcher,
  );
  const panel = data?.panel;

  // Seeded once from the saved panel, then owned by the page until a save.
  const [draft, setDraft] = useState<Draft | null>(null);
  if (panel && draft === null) setDraft(draftOf(panel));

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const leaveGuard = useConfirmClose(() => router.push("/admin/panel"), {
    description: "Your changes to this panel won't be saved.",
  });

  const branchCourts = useMemo(
    () =>
      filter(
        courtData?.courts ?? [],
        (c) => c.isActive && c.branchId === panel?.branchId,
      ).sort(byCode),
    [courtData, panel?.branchId],
  );
  const courtById = useMemo(
    () => new Map(map(branchCourts, (c) => [c.id, c])),
    [branchCourts],
  );

  const onPanel = useMemo(
    () =>
      filter(
        map(draft?.courtIds ?? [], (cid) => courtById.get(cid)),
        (c): c is BranchCourt => c != null,
      ),
    [draft?.courtIds, courtById],
  );
  const available = useMemo(
    () => filter(branchCourts, (c) => !includes(draft?.courtIds, c.id)),
    [branchCourts, draft?.courtIds],
  );

  const dirty =
    !!panel &&
    !!draft &&
    !isEqual(
      { ...draft, name: draft.name.trim(), columns: draft.columns.trim() },
      draftOf(panel),
    );
  const invalidName = draft ? nameError(draft.name) : null;
  const invalidColumns = draft ? columnsError(draft.columns) : null;

  // Reload / closing the tab with unsaved changes gets the browser's own prompt.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  function goBack() {
    if (dirty) leaveGuard.ask();
    else router.push("/admin/panel");
  }

  async function save() {
    if (!draft || invalidName || invalidColumns) return;
    setSaving(true);
    const res = await fetch(panelKey, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: draft.name.trim(),
        columns: Number(draft.columns),
        courtIds: draft.courtIds,
      }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setSaving(false);
    if (!res?.ok) {
      // The draft stays exactly as it is, so Save can simply be pressed again.
      toast.error(
        body.error ??
          "Couldn't save the panel. Your changes are kept — try again.",
      );
      return;
    }
    await mutate({ panel: body.panel }, { revalidate: false });
    setDraft(draftOf(body.panel));
    toast.success(`${body.panel.name} saved`);
  }

  async function deletePanel() {
    const res = await fetch(panelKey, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete the panel.");
      setDeleting(false);
      return;
    }
    toast.success(`${panel?.name} deleted`);
    router.push("/admin/panel");
  }

  const update = (patch: Partial<Draft>) =>
    setDraft((d) => (d ? { ...d, ...patch } : d));

  if (loadError) {
    return (
      <div className="py-16 text-center">
        <p className="mb-3 text-[14px] text-[#6B685F]">
          That panel doesn&rsquo;t exist or was deleted.
        </p>
        <Link
          href="/admin/panel"
          className={buttonVariants({ variant: "outline" })}
        >
          <ArrowLeft className="h-4 w-4" />
          Panels
        </Link>
      </div>
    );
  }

  if (!panel || !draft || !courtData) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <BrandLoader />
      </div>
    );
  }

  return (
    <div>
      {/* Header — breadcrumb, back, title, then the panel's own actions. */}
      <div className="mb-6">
        <div className="mb-2 flex items-center gap-1.5 text-[12px] text-[#8A8598]">
          <button
            type="button"
            onClick={goBack}
            className="hover:text-[#1E3FBF]"
          >
            Panels
          </button>
          <ChevronRight className="h-3 w-3" />
          <span className="truncate text-[#16151F]">{panel.name}</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={goBack}
            aria-label="Back to Panels"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E4E1DA] bg-white hover:bg-[#F5F6F8]"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h1
            className="min-w-0 truncate text-[21px] uppercase"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {panel.name}
          </h1>
          <div className="ml-auto flex items-center gap-2">
            <Link
              href={`/admin/panel/${panel.id}/live`}
              className={buttonVariants({ variant: "outline" })}
            >
              <MonitorPlay className="h-4 w-4" />
              Live
            </Link>
            <Button variant="outline" onClick={() => setDeleting(true)}>
              <Trash2 className="h-4 w-4" />
              Delete
            </Button>
            <Button
              variant="gradient"
              className="px-5"
              onClick={save}
              disabled={!dirty || !!invalidName || !!invalidColumns || saving}
            >
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      </div>

      <div className="max-w-[1100px] space-y-4">
        {/* Settings */}
        <section className="rounded-xl border border-[#E4E1DA] bg-white">
          <header className="border-b border-[#E4E1DA] px-4 py-3">
            <h2 className="text-[13px] font-bold tracking-wide uppercase">
              Settings
            </h2>
          </header>
          <div className="grid gap-4 p-4 sm:grid-cols-[120px_1fr] sm:items-center">
            <Label htmlFor="panel-name" required>
              Name
            </Label>
            <div className="space-y-1">
              <Input
                id="panel-name"
                maxLength={40}
                value={draft.name}
                aria-invalid={!!invalidName || undefined}
                onChange={(e) => update({ name: e.target.value })}
                className="max-w-sm"
              />
              {invalidName ? (
                <p className="text-[12px] text-destructive">{invalidName}</p>
              ) : null}
            </div>

            <Label htmlFor="panel-columns" required>
              Layout Columns
            </Label>
            <div className="space-y-1">
              <Input
                id="panel-columns"
                type="number"
                inputMode="numeric"
                min={COLUMNS_MIN}
                step={1}
                value={draft.columns}
                aria-invalid={!!invalidColumns || undefined}
                onChange={(e) => update({ columns: e.target.value })}
                className="max-w-sm"
              />
              {invalidColumns ? (
                <p className="text-[12px] text-destructive">{invalidColumns}</p>
              ) : null}
            </div>

            <Label>Branch</Label>
            <p className="text-[14px]">
              {panel.branch.name}{" "}
              <span className="text-[12px] text-[#8A8598]">
                · can&rsquo;t be changed
              </span>
            </p>
          </div>
        </section>

        {/* Courts */}
        <div>
          <p className="mb-3 text-[13px] text-[#6B685F]">
            Drag courts between the two lists. The order on the right is the
            order on the live screen.
          </p>
          <CourtLists
            branchName={panel.branch.name}
            available={available}
            onPanel={onPanel}
            onChange={(courtIds) => update({ courtIds })}
          />
        </div>
      </div>

      {leaveGuard.confirmDialog}

      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete &ldquo;{panel.name}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Any screen showing this panel stops updating. Courts and bookings
              aren&rsquo;t affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={deletePanel}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * SortableJS "shared lists": both lists join one group, so a court can be dragged
 * within the right list to reorder, or across to add / remove. SortableJS moves the
 * DOM node itself; React must stay the owner of the lists, so each drop puts the
 * node back where it came from and replays the move as a state change instead.
 * Only `li[data-court-id]` items live inside each list, so DOM indexes and list
 * indexes always agree.
 */
function CourtLists({
  branchName,
  available,
  onPanel,
  onChange,
}: {
  branchName: string;
  available: BranchCourt[];
  onPanel: BranchCourt[];
  onChange: (courtIds: string[]) => void;
}) {
  const leftRef = useRef<HTMLUListElement>(null);
  const rightRef = useRef<HTMLUListElement>(null);
  // Read inside SortableJS callbacks, which are bound once.
  const latest = useRef({ onPanel, onChange });
  useEffect(() => {
    latest.current = { onPanel, onChange };
  });

  useEffect(() => {
    const left = leftRef.current;
    const right = rightRef.current;
    if (!left || !right) return;

    function onEnd(evt: Sortable.SortableEvent) {
      const { item, from, to, oldIndex, newIndex } = evt;
      if (oldIndex == null || newIndex == null) return;
      const courtId = item.dataset.courtId!;
      item.remove();
      from.insertBefore(item, from.children[oldIndex] ?? null);

      const ids = map(latest.current.onPanel, "id");
      let next: string[] | null = null;
      if (from === right && to === right) {
        if (oldIndex === newIndex) return;
        next = without(ids, courtId);
        next.splice(newIndex, 0, courtId);
      } else if (to === right) {
        next = [...ids];
        next.splice(newIndex, 0, courtId);
      } else if (from === right) {
        next = without(ids, courtId);
      }
      // Re-render before the browser paints: the card was just put back where it
      // started, and a deferred render would flash it there for a frame.
      if (next) flushSync(() => latest.current.onChange(next));
    }

    const common: Sortable.Options = {
      group: "panel-courts",
      animation: 200,
      easing: "cubic-bezier(0.2, 0, 0, 1)",
      draggable: "li[data-court-id]",
      // A few pixels of slack so a click doesn't turn into a tiny drag.
      fallbackTolerance: 4,
      // On a touchscreen a short hold picks a court up, so a swipe still
      // scrolls the page.
      delay: 150,
      delayOnTouchOnly: true,
      touchStartThreshold: 5,
      // Cards trade places once the dragged one covers most of a neighbour,
      // not at its edge — steadier when moving through a long list.
      swapThreshold: 0.65,
      forceFallback: true,
      ghostClass: "court-ghost",
      fallbackClass: "court-lifted",
      onEnd,
    };
    const sortables = [
      Sortable.create(left, { ...common, sort: false }),
      Sortable.create(right, common),
    ];
    return () => sortables.forEach((s) => s.destroy());
  }, []);

  // The placeholder and the lifted copy SortableJS draws while dragging.
  const dragStyles =
    "[&_.court-ghost]:border-dashed [&_.court-ghost]:border-[#1E3FBF] [&_.court-ghost]:bg-[#EEF2FF] [&_.court-ghost>*]:opacity-0 [&_.court-lifted]:cursor-grabbing [&_.court-lifted]:shadow-[0_12px_28px_-8px_rgba(22,21,31,0.35)] [&_.court-lifted]:rotate-1";

  return (
    // Each list stretches to the bottom of its card (the cards match heights), so
    // a court dropped in the empty space under the last one lands at the end
    // instead of snapping back.
    <div className="grid gap-4 md:grid-cols-2">
      <section className="flex flex-col rounded-xl border border-[#E4E1DA] bg-white">
        <header className="flex items-center justify-between border-b border-[#E4E1DA] px-4 py-3">
          <h2 className="text-[13px] font-bold tracking-wide uppercase">
            Available · {branchName}
          </h2>
          <span className="rounded-full bg-[#F0EFEC] px-2 text-[12px] font-bold tabular-nums">
            {available.length}
          </span>
        </header>
        <div className="relative flex flex-1 flex-col p-3">
          {available.length === 0 ? (
            <p className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-lg border-2 border-dashed border-[#E4E1DA] text-[13px] text-[#6B685F]">
              Every {branchName} court is on this panel
            </p>
          ) : null}
          <ul
            ref={leftRef}
            className={cn("min-h-24 flex-1 space-y-2", dragStyles)}
          >
            {map(available, (court) => (
              <li
                key={court.id}
                data-court-id={court.id}
                className="flex cursor-grab items-center gap-3 rounded-lg border border-dashed border-[#CFCBC2] bg-white px-3 py-2.5 active:cursor-grabbing"
              >
                <GripVertical className="h-4 w-4 text-[#B5B1A7]" aria-hidden />
                <span className="flex-1 text-[14px] font-bold uppercase">
                  {court.code}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="flex flex-col rounded-xl border border-[#E4E1DA] bg-white">
        <header className="flex items-center justify-between border-b border-[#E4E1DA] px-4 py-3">
          <h2 className="text-[13px] font-bold tracking-wide text-[#1E3FBF] uppercase">
            On this panel
          </h2>
          <span className="rounded-full bg-[#1E3FBF] px-2 text-[12px] font-bold text-white tabular-nums">
            {onPanel.length}
          </span>
        </header>
        <div className="relative flex flex-1 flex-col p-3">
          {onPanel.length === 0 ? (
            <p className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-lg border-2 border-dashed border-[#C7D0F5] text-[13px] text-[#6B685F]">
              Drag courts here
            </p>
          ) : null}
          <ul
            ref={rightRef}
            className={cn("min-h-24 flex-1 space-y-2", dragStyles)}
          >
            {map(onPanel, (court, i) => (
              <li
                key={court.id}
                data-court-id={court.id}
                className="flex cursor-grab items-center gap-3 rounded-lg border border-[#E4E1DA] bg-white px-3 py-2.5 active:cursor-grabbing"
              >
                <GripVertical className="h-4 w-4 text-[#B5B1A7]" aria-hidden />
                <span
                  className="w-7 text-[18px] text-[#6B685F] tabular-nums"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className="flex-1 text-[14px] font-bold uppercase">
                  {court.code}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
