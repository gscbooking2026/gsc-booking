"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { countBy, filter, map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { ChevronRight, MonitorPlay, Plus } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fetcher } from "@/lib/fetcher";
import { TableSkeletonRows } from "../_components/table-skeleton";
import { useConfirmClose } from "../_components/confirm-close";
import {
  type BranchCourt,
  type Panel,
  COLUMNS_MIN,
  PanelStatusBadge,
  columnsError,
  columnsLabel,
} from "./shared";

type Branch = { id: string; name: string; isActive: boolean };

// `columns` is kept as typed so the field can be cleared mid-edit; it's sent as a number.
const EMPTY_FORM = { name: "", branchId: "", columns: "" };
type FormErrors = Partial<Record<"name" | "branchId" | "columns", string>>;

/** Mirrors panelCreateSchema so the form can point at the field before a round trip. */
function validate(form: typeof EMPTY_FORM): FormErrors {
  const errors: FormErrors = {};
  const name = form.name.trim();
  if (!name) errors.name = "Name is required";
  else if (name.length > 40)
    errors.name = "Name must be 40 characters or fewer";
  if (!form.branchId) errors.branchId = "Choose a branch";
  const columns = columnsError(form.columns);
  if (columns) errors.columns = columns;
  return errors;
}

export function PanelsClient() {
  const router = useRouter();
  const { data, isLoading } = useSWR<{ panels: Panel[] }>(
    "/api/admin/panels",
    fetcher,
    {
      onError: () => toast.error("Failed to load panels."),
    },
  );
  const panels = data?.panels ?? [];

  const [adding, setAdding] = useState(false);

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        <p className="text-[13px] text-[#6B685F]">
          {isLoading
            ? ""
            : `${panels.length} panel${panels.length === 1 ? "" : "s"}`}
        </p>
        <Button
          onClick={() => setAdding(true)}
          size="lg"
          variant="gradient"
          className="ml-auto px-5"
        >
          <Plus className="h-4 w-4" />
          Add panel
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
        <Table>
          <TableHeader className="max-sm:hidden">
            <TableRow>
              <TableHead>Panel</TableHead>
              <TableHead>Branch</TableHead>
              <TableHead>Courts</TableHead>
              <TableHead>Layout Columns</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-[140px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={6} /> : null}
            {map(panels, (panel) => (
              <TableRow
                key={panel.id}
                className="cursor-pointer"
                onClick={() => router.push(`/admin/panel/${panel.id}`)}
              >
                <TableCell>
                  <span className="font-bold uppercase">{panel.name}</span>
                  {/* Phone: the column headings are hidden, so the facts ride under the name. */}
                  <span className="mt-0.5 block text-[12px] text-[#6B685F] sm:hidden">
                    {panel.branch.name} · {panel.courts.length} courts ·{" "}
                    {columnsLabel(panel.columns)}
                  </span>
                </TableCell>
                <TableCell className="text-[#6B685F] max-sm:hidden">
                  {panel.branch.name}
                </TableCell>
                <TableCell className="max-sm:hidden">
                  <span className="font-bold tabular-nums">
                    {panel.courts.length}
                  </span>{" "}
                  <span className="text-[#6B685F]">
                    {panel.courts.length === 1 ? "court" : "courts"}
                  </span>
                </TableCell>
                <TableCell className="text-[#6B685F] max-sm:hidden">
                  {columnsLabel(panel.columns)}
                </TableCell>
                <TableCell className="max-sm:hidden">
                  <PanelStatusBadge panel={panel} />
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex items-center justify-end gap-2">
                    <Link
                      href={`/admin/panel/${panel.id}/live`}
                      onClick={(e) => e.stopPropagation()}
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                      })}
                    >
                      <MonitorPlay className="h-3.5 w-3.5" />
                      Live
                    </Link>
                    <ChevronRight
                      className="h-4 w-4 text-[#8A8598]"
                      aria-hidden
                    />
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {!isLoading && panels.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={6}
                  className="py-10 text-center text-[13px] text-[#8A8598]"
                >
                  No panels yet — add the first one.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      {adding ? <AddPanelDialog onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

/** Name, branch and columns only. Courts are added on the panel page it opens. */
function AddPanelDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { data: branchData } = useSWR<{ branches: Branch[] }>(
    "/api/admin/branches",
    fetcher,
  );
  const { data: courtData } = useSWR<{ courts: BranchCourt[] }>(
    "/api/admin/courts",
    fetcher,
  );
  const branches = filter(branchData?.branches ?? [], (b) => b.isActive);
  const courtCount = useMemo(
    () =>
      countBy(
        filter(courtData?.courts ?? [], (c) => c.isActive),
        "branchId",
      ),
    [courtData],
  );

  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState<FormErrors>({});
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  // The X, the backdrop and Esc only ask before throwing away something typed.
  const closeGuard = useConfirmClose(onClose);
  const touched =
    form.name.trim() !== "" ||
    form.branchId !== "" ||
    form.columns.trim() !== "";

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const found = validate(form);
    setErrors(found);
    if (found.name) return nameRef.current?.focus();
    if (found.branchId) return document.getElementById("panel-branch")?.focus();
    if (found.columns) return document.getElementById("panel-columns")?.focus();

    setSaving(true);
    const res = await fetch("/api/admin/panels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, columns: Number(form.columns) }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setSaving(false);
      toast.error(body.error ?? "Failed to create the panel.");
      return;
    }
    toast.success(`${body.panel.name} created · now add its courts`);
    router.push(`/admin/panel/${body.panel.id}`);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) =>
        touched ? closeGuard.handleOpenChange(open) : !open && onClose()
      }
    >
      <DialogContent className="sm:max-w-[480px]">
        <form onSubmit={handleCreate} noValidate>
          <DialogHeader>
            <DialogTitle>Add panel</DialogTitle>
            <DialogDescription>
              Next, you&rsquo;ll add this branch&rsquo;s courts to the panel.
            </DialogDescription>
          </DialogHeader>

          <div className="my-5 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="panel-name" required>
                Panel name
              </Label>
              <Input
                id="panel-name"
                ref={nameRef}
                autoFocus
                maxLength={40}
                value={form.name}
                aria-invalid={!!errors.name || undefined}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Badminton hall"
              />
              {errors.name ? (
                <p className="text-[12px] text-destructive">{errors.name}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="panel-branch" required>
                Branch
              </Label>
              <Select
                value={form.branchId}
                onValueChange={(v) => v && setForm({ ...form, branchId: v })}
                items={Object.fromEntries(map(branches, (b) => [b.id, b.name]))}
              >
                <SelectTrigger
                  id="panel-branch"
                  className="w-full"
                  aria-invalid={!!errors.branchId || undefined}
                >
                  <SelectValue placeholder="Choose a branch" />
                </SelectTrigger>
                <SelectContent>
                  {map(branches, (b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                      <span className="ml-1 text-[#8A8598]">
                        · {courtCount[b.id] ?? 0} courts
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.branchId ? (
                <p className="text-[12px] text-destructive">
                  {errors.branchId}
                </p>
              ) : null}
              <p className="text-[12px] text-[#8A8598]">
                Can&rsquo;t be changed later.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="panel-columns" required>
                Layout Columns
              </Label>
              <Input
                id="panel-columns"
                type="number"
                inputMode="numeric"
                min={COLUMNS_MIN}
                step={1}
                value={form.columns}
                aria-invalid={!!errors.columns || undefined}
                onChange={(e) => setForm({ ...form, columns: e.target.value })}
                className="w-full"
              />
              {errors.columns ? (
                <p className="text-[12px] text-destructive">{errors.columns}</p>
              ) : null}
            </div>
          </div>

          <DialogFooter>
            <Button type="submit" variant="gradient" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>

        {closeGuard.confirmDialog}
      </DialogContent>
    </Dialog>
  );
}
