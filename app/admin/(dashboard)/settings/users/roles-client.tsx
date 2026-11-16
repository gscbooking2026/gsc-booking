"use client";

import { useState } from "react";
import { filter, map, groupBy, includes, xor } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Eye, ShieldCheck } from "lucide-react";
import { RecordViewDialog, type ViewField, type ViewStatus } from "../../_components/record-view-dialog";
import { useConfirmClose } from "../../_components/confirm-close";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Skeleton } from "@/components/ui/skeleton";
import { fetcher } from "@/lib/fetcher";
import { TableSkeletonRows, ListCountSkeleton } from "../../_components/table-skeleton";
import { SortableHead, useTableSort } from "../../_components/table-sort";
import { TablePagination } from "../../_components/table-pagination";
import { RefreshBar } from "../../_components/refresh-bar";
import { useServerList } from "../../_components/use-server-list";

type RoleRow = {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: { permissionId: string }[];
};

type Permission = { id: string; code: string; name: string; groupName: string | null };

/** `GET /api/admin/roles?limit=…` — one page plus the total. */
type RolePage = {
  roles: RoleRow[];
  /** Every role — what the pager pages through. */
  total: number;
};

/** Settings › Roles, paged by the server (2026-11-02) — see useServerList. */
export function RolesClient() {
  const sort = useTableSort({ key: "id", dir: "desc" });
  const { data, isLoading, mutate, pagination, refetching } = useServerList<RolePage>(
    "/api/admin/roles",
    { sort: sort.sort.key, dir: sort.sort.dir },
    "Failed to load roles.",
  );
  const { data: permissionData, isLoading: permissionsLoading } = useSWR<{ permissions: Permission[] }>(
    "/api/admin/permissions",
    fetcher,
    { onError: () => toast.error("Failed to load permissions.") },
  );
  const roles = data?.roles ?? [];
  const total = data?.total ?? 0;
  const permissions = permissionData?.permissions ?? [];
  const groupedPermissions = groupBy(permissions, (p) => p.groupName ?? "Other");

  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<RoleRow | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [viewTarget, setViewTarget] = useState<RoleRow | null>(null);

  function openEdit(role: RoleRow) {
    setEditing(role);
    setSelectedIds(map(role.permissions, (p) => p.permissionId));
    setDrawerOpen(true);
  }

  function togglePermission(id: string) {
    setSelectedIds((prev) => xor(prev, [id]));
  }

  async function handleSave() {
    if (!editing) return;
    setSaving(true);
    const res = await fetch(`/api/admin/roles/${editing.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ permissionIds: selectedIds }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save permissions.");
      return;
    }

    toast.success("Permissions updated.");
    setDrawerOpen(false);
    mutate();
  }

  return (
    <div>
      <div className="mb-4">
        <p className="text-[13px] text-[#6B685F]">
          {isLoading ? <ListCountSkeleton /> : `${total} role${total === 1 ? "" : "s"}`}
        </p>
      </div>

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
              <SortableHead sort={sort} sortKey="description">Description</SortableHead>
              <SortableHead sort={sort} sortKey="permissions" defaultDir="desc">Permissions</SortableHead>
              <TableHead className="w-[100px]" />
            </TableRow>
          </TableHeader>
          <TableBody className={refetching ? "opacity-60 transition-opacity duration-200" : "transition-opacity duration-200"}>
            {isLoading ? <TableSkeletonRows columns={5} /> : null}
            {map(roles, (r) => (
              <TableRow key={r.id} className="cursor-pointer" onClick={() => setViewTarget(r)}>
                <TableCell className="text-[#6B685F] tabular-nums">{r.id}</TableCell>
                <TableCell className="font-medium">{r.name}</TableCell>
                <TableCell className="text-[#6B685F]">{r.description ?? "—"}</TableCell>
                <TableCell className="text-[#6B685F]">
                  {r.permissions.length} of {permissions.length}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={(e) => {
                      e.stopPropagation();
                      setViewTarget(r);
                    }}
                    aria-label={`View ${r.name}`}
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" onClick={(e) => {
   e.stopPropagation();
   openEdit(r);
 }} aria-label={`Edit permissions for ${r.name}`}>
                    <ShieldCheck className="h-4 w-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!isLoading && roles.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-[13px] text-[#8A8598]">
                  No roles yet.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        <TablePagination pagination={pagination} label="roles" />
      </div>

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing?.name} Permissions</SheetTitle>
          </SheetHeader>
          <div className="space-y-5 px-4">
            {permissionsLoading
              ? map([0, 1], (g) => (
                  <div key={g} className="space-y-2">
                    <Skeleton className="h-3 w-24" />
                    <div className="space-y-2">
                      {map([0, 1, 2], (i) => (
                        <div
                          key={i}
                          className="flex items-start gap-2.5 rounded-lg border border-[#E4E1DA] px-3 py-2.5"
                        >
                          <Skeleton className="mt-0.5 h-4 w-4 rounded" />
                          <Skeleton className="h-3.5 w-40" />
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              : null}
            {map(Object.entries(groupedPermissions), ([groupName, perms]) => (
              <div key={groupName} className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#8A8598]">{groupName}</div>
                <div className="space-y-2">
                  {map(perms, (p) => (
                    <label
                      key={p.id}
                      className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#E4E1DA] px-3 py-2.5"
                    >
                      <Checkbox
                        checked={includes(selectedIds, p.id)}
                        onCheckedChange={() => togglePermission(p.id)}
                        className="mt-0.5"
                      />
                      <span className="text-[13px]">{p.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
            {!permissionsLoading && permissions.length === 0 ? (
              <p className="text-[13px] text-[#8A8598]">No permissions defined.</p>
            ) : null}
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={saving || permissionsLoading} variant="gradient">
              {saving ? "Saving…" : "Save"}
            </Button>
          </SheetFooter>
          {closeGuard.confirmDialog}
        </SheetContent>
      </Sheet>

      <RecordViewDialog
        open={!!viewTarget}
        onOpenChange={(open) => !open && setViewTarget(null)}
        title={viewTarget?.name ?? ""}
        subtitle="Role"
        status={viewTarget ? roleStatus(viewTarget) : null}
        fields={viewTarget ? roleFields(viewTarget, permissions) : []}
      />
    </div>
  );
}

function roleFields(r: RoleRow, permissions: Permission[]): ViewField[] {
  const grantedIds = map(r.permissions, (rp) => rp.permissionId);
  const granted = filter(permissions, (p) => includes(grantedIds, p.id));
  return [
    { label: "Name", value: r.name },
    { label: "Permissions", value: `${r.permissions.length} of ${permissions.length}` },
    { label: "Description", value: r.description, wide: true },
    { label: "Granted", value: map(granted, (p) => p.name).join(", "), wide: true, section: "Permissions" },
  ];
}

function roleStatus(r: RoleRow): ViewStatus {
  return r.isSystem ? { label: "System role", tone: "neutral" } : { label: "Custom role", tone: "positive" };
}
