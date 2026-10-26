"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { filter, includes, isEqual, map, without } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import Sortable from "sortablejs";
import { ChevronLeft, GripVertical, MonitorPlay, Plus, Trash2, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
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
import { type BranchCourt, type Panel, type PanelLayout, LayoutToggle } from "../shared";

type Draft = { name: string; layout: PanelLayout; courtIds: string[] };

function draftOf(panel: Panel): Draft {
  return { name: panel.name, layout: panel.layout, courtIds: map(panel.courts, "id") };
}

function nameError(name: string) {
  const trimmed = name.trim();
  if (!trimmed) return "Name is required";
  if (trimmed.length > 40) return "Name must be 40 characters or fewer";
  return null;
}

/** "Badminton Court 2" before "Badminton Court 10" — branch order is by code. */
const byCode = (a: BranchCourt, b: BranchCourt) => a.code.localeCompare(b.code, undefined, { numeric: true });

/**
 * The full-screen panel page: two shared lists — the branch's other courts on the
 * left, the panel's courts in live order on the right — plus name and layout.
 * Everything is a local draft until Save changes; the live screen keeps showing
 * the saved panel until then.
 */
export function PanelEditor({ id }: { id: string }) {
  const router = useRouter();
  const panelKey = `/api/admin/panels/${id}`;
  const { data, error: loadError, mutate } = useSWR<{ panel: Panel }>(panelKey, fetcher);
  const { data: courtData } = useSWR<{ courts: BranchCourt[] }>("/api/admin/courts", fetcher);
  const panel = data?.panel;

  // Seeded once from the saved panel, then owned by the page until a save or discard.
  const [draft, setDraft] = useState<Draft | null>(null);
  if (panel && draft === null) setDraft(draftOf(panel));

  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const branchCourts = useMemo(
    () =>
      filter(courtData?.courts ?? [], (c) => c.isActive && c.branchId === panel?.branchId).sort(byCode),
    [courtData, panel?.branchId],
  );
  const courtById = useMemo(() => new Map(map(branchCourts, (c) => [c.id, c])), [branchCourts]);

  const onPanel = useMemo(
    () => filter(map(draft?.courtIds ?? [], (cid) => courtById.get(cid)), (c): c is BranchCourt => c != null),
    [draft?.courtIds, courtById],
  );
  const available = useMemo(
    () => filter(branchCourts, (c) => !includes(draft?.courtIds, c.id)),
    [branchCourts, draft?.courtIds],
  );

  const dirty = !!panel && !!draft && !isEqual({ ...draft, name: draft.name.trim() }, draftOf(panel));
  const invalidName = draft ? nameError(draft.name) : null;

  const goBack = useCallback(() => {
    if (dirty) setLeaving(true);
    else router.push("/admin/panel");
  }, [dirty, router]);

  // Esc does what ‹ Panels does. Ignored while a dialog owns the keyboard.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || deleting || document.querySelector("[role=dialog], [role=alertdialog]")) return;
      if (leaving) setLeaving(false);
      else goBack();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goBack, leaving, deleting]);

  // Reload / closing the tab with unsaved changes gets the browser's own prompt.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  async function save() {
    if (!draft || invalidName) return;
    setSaving(true);
    setSaveFailed(false);
    const res = await fetch(panelKey, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: draft.name.trim(), layout: draft.layout, courtIds: draft.courtIds }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setSaving(false);
    if (!res?.ok) {
      // The draft stays exactly as it is — the bar offers Retry.
      setSaveFailed(true);
      if (body.error) toast.error(body.error);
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

  const update = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const addCourt = (cid: string) => setDraft((d) => (d ? { ...d, courtIds: [...d.courtIds, cid] } : d));
  const removeCourt = (cid: string) => setDraft((d) => (d ? { ...d, courtIds: without(d.courtIds, cid) } : d));

  if (loadError) {
    return (
      <FullScreen>
        <div className="m-auto text-center">
          <p className="mb-3 text-[14px] text-[#6B685F]">That panel doesn&rsquo;t exist or was deleted.</p>
          <Link href="/admin/panel" className={buttonVariants({ variant: "outline" })}>
            <ChevronLeft className="h-4 w-4" />
            Panels
          </Link>
        </div>
      </FullScreen>
    );
  }

  if (!panel || !draft || !courtData) {
    return (
      <FullScreen>
        <div className="m-auto">
          <BrandLoader />
        </div>
      </FullScreen>
    );
  }

  return (
    <FullScreen>
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-3 border-b border-[#E4E1DA] bg-white px-4 py-3 lg:px-6">
        <Button variant="outline" onClick={goBack}>
          <ChevronLeft className="h-4 w-4" />
          Panels
        </Button>
        <div className="min-w-0">
          <input
            aria-label="Panel name"
            maxLength={40}
            value={draft.name}
            onChange={(e) => update({ name: e.target.value })}
            className={cn(
              "w-[min(18rem,60vw)] rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-[22px] uppercase outline-none hover:border-[#E4E1DA] focus:border-[#1E3FBF]",
              invalidName && "border-destructive",
            )}
            style={{ fontFamily: "var(--font-display)" }}
          />
          {invalidName ? <p className="px-1.5 text-[12px] text-destructive">{invalidName}</p> : null}
        </div>
        <span className="rounded-full bg-[#EEEAFE] px-2.5 py-0.5 text-[12px] font-medium text-[#5B3FD6]">
          {panel.branch.name}
        </span>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold tracking-wide text-[#6B685F] uppercase max-sm:hidden">Layout</span>
          <LayoutToggle value={draft.layout} onChange={(layout) => update({ layout })} />
          <span className="mx-1 h-6 w-px bg-[#E4E1DA] max-sm:hidden" />
          <Link href={`/admin/panel/${panel.id}/live`} className={buttonVariants({ variant: "outline" })}>
            <MonitorPlay className="h-4 w-4" />
            Live
          </Link>
          <Button variant="outline" onClick={() => setDeleting(true)}>
            <Trash2 className="h-4 w-4" />
            Delete
          </Button>
          {dirty ? (
            <Button variant="outline" onClick={() => setDraft(draftOf(panel))} disabled={saving}>
              Discard
            </Button>
          ) : null}
          <Button variant="gradient" onClick={save} disabled={!dirty || !!invalidName || saving}>
            {saving ? "Saving…" : dirty ? "Save changes" : "Saved"}
          </Button>
        </div>
      </div>

      {leaving ? (
        <Bar tone="warn">
          <span>You have unsaved changes to {panel.name}.</span>
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setLeaving(false)}>
              Keep editing
            </Button>
            <Button size="sm" variant="destructive" onClick={() => router.push("/admin/panel")}>
              Discard and go back
            </Button>
          </div>
        </Bar>
      ) : null}

      {saveFailed ? (
        <Bar tone="error">
          <span>
            Couldn&rsquo;t save {panel.name}. The live screen still shows the last saved layout. Your changes are kept
            here.
          </span>
          <Button size="sm" variant="outline" className="ml-auto" onClick={save} disabled={saving}>
            Retry save
          </Button>
        </Bar>
      ) : null}

      {/* Body */}
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1100px] px-4 py-5 lg:px-6">
          <p className="mb-4 text-[13px] text-[#6B685F]">
            Drag courts between the two lists, or use + and ×. The order on the right is the order on the live screen.
          </p>
          <CourtLists
            branchName={panel.branch.name}
            available={available}
            onPanel={onPanel}
            onAdd={addCourt}
            onRemove={removeCourt}
            onChange={(courtIds) => update({ courtIds })}
          />
        </div>
      </div>

      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &ldquo;{panel.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              Any screen showing this panel stops updating. Courts and bookings aren&rsquo;t affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={deletePanel}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </FullScreen>
  );
}

/** Covers the dashboard chrome — the panel page is a full-screen task. */
function FullScreen({ children }: { children: React.ReactNode }) {
  return <div className="fixed inset-0 z-40 flex flex-col bg-[#F5F6F8] text-[#16151F]">{children}</div>;
}

function Bar({ tone, children }: { tone: "warn" | "error"; children: React.ReactNode }) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-3 border-b px-4 py-2.5 text-[13px] lg:px-6",
        tone === "warn" ? "border-[#F3C27A] bg-[#FDEFD9] text-[#7A4A06]" : "border-[#F2B8B8] bg-[#FCE8E8] text-[#7F1D1D]",
      )}
    >
      {children}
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
  onAdd,
  onRemove,
  onChange,
}: {
  branchName: string;
  available: BranchCourt[];
  onPanel: BranchCourt[];
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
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
      if (from === right && to === right) {
        if (oldIndex === newIndex) return;
        const next = without(ids, courtId);
        next.splice(newIndex, 0, courtId);
        latest.current.onChange(next);
      } else if (to === right) {
        const next = [...ids];
        next.splice(newIndex, 0, courtId);
        latest.current.onChange(next);
      } else if (from === right) {
        latest.current.onChange(without(ids, courtId));
      }
    }

    const common: Sortable.Options = {
      group: "panel-courts",
      animation: 150,
      draggable: "li[data-court-id]",
      filter: "button",
      preventOnFilter: false,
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
    "[&_.court-ghost]:border-dashed [&_.court-ghost]:border-[#1E3FBF] [&_.court-ghost]:bg-[#EEF2FF] [&_.court-ghost>*]:opacity-0 [&_.court-lifted]:shadow-[0_12px_28px_-8px_rgba(22,21,31,0.35)] [&_.court-lifted]:rotate-1";

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section className="rounded-xl border border-[#E4E1DA] bg-white">
        <header className="flex items-center justify-between border-b border-[#E4E1DA] px-4 py-3">
          <h2 className="text-[13px] font-bold tracking-wide uppercase">Available · {branchName}</h2>
          <span className="rounded-full bg-[#F0EFEC] px-2 text-[12px] font-bold tabular-nums">{available.length}</span>
        </header>
        <div className="relative p-3">
          {available.length === 0 ? (
            <p className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-lg border-2 border-dashed border-[#E4E1DA] text-[13px] text-[#6B685F]">
              Every {branchName} court is on this panel
            </p>
          ) : null}
          <ul ref={leftRef} className={cn("min-h-24 space-y-2", dragStyles)}>
            {map(available, (court) => (
              <li
                key={court.id}
                data-court-id={court.id}
                className="flex cursor-grab items-center gap-3 rounded-lg border border-dashed border-[#CFCBC2] bg-white px-3 py-2.5 active:cursor-grabbing"
              >
                <GripVertical className="h-4 w-4 text-[#B5B1A7]" aria-hidden />
                <span className="flex-1 text-[14px] font-bold uppercase">{court.code}</span>
                <button
                  type="button"
                  onClick={() => onAdd(court.id)}
                  aria-label={`Add ${court.code} to this panel`}
                  className="flex h-7 w-7 items-center justify-center rounded-md border border-[#E4E1DA] text-[#1E3FBF] hover:bg-[#EEF2FF]"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="rounded-xl border border-[#E4E1DA] bg-white">
        <header className="flex items-center justify-between border-b border-[#E4E1DA] px-4 py-3">
          <h2 className="text-[13px] font-bold tracking-wide text-[#1E3FBF] uppercase">On this panel</h2>
          <span className="rounded-full bg-[#1E3FBF] px-2 text-[12px] font-bold text-white tabular-nums">
            {onPanel.length}
          </span>
        </header>
        <div className="relative p-3">
          {onPanel.length === 0 ? (
            <p className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-lg border-2 border-dashed border-[#C7D0F5] text-[13px] text-[#6B685F]">
              Drag courts here
            </p>
          ) : null}
          <ul ref={rightRef} className={cn("min-h-24 space-y-2", dragStyles)}>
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
                <span className="flex-1 text-[14px] font-bold uppercase">{court.code}</span>
                <button
                  type="button"
                  onClick={() => onRemove(court.id)}
                  aria-label={`Remove ${court.code} from this panel`}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-[#6B685F] hover:bg-[#F5F6F8]"
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
