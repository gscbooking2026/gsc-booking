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
import { dateToShortDate } from "@/lib/time";

type UserRow = {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  roleId: string;
  role: { id: string; name: string };
  internalNote: string | null;
  deletedAt: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

type Role = { id: string; name: string };

/** `GET /api/admin/users?limit=…` — one page plus the total. */
type UserPage = {
  users: UserRow[];
  /** Every live user — what the pager pages through. */
  total: number;
};

const EMPTY_FORM = { name: "", email: "", password: "", roleId: "", internalNote: "", isActive: true };

/** Settings › Users, paged by the server (2026-11-02) — see useServerList. */
export function UsersClient() {
  // The role picker needs every role, so this is the unpaged list.
  const { data: roleData, isLoading: rolesLoading } = useSWR<{ roles: Role[] }>("/api/admin/roles", fetcher);
  const roles = roleData?.roles ?? [];
  const sort = useTableSort({ key: "id", dir: "desc" });
  const { data, isLoading, mutate, pagination, refetching } = useServerList<UserPage>(
    "/api/admin/users",
    { sort: sort.sort.key, dir: sort.sort.dir },
    "Failed to load users.",
  );
  const users = data?.users ?? [];
  const total = data?.total ?? 0;

  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UserRow | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [viewTarget, setViewTarget] = useState<UserRow | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  function openEdit(user: UserRow) {
    setEditing(user);
    setForm({
      name: user.name,
      email: user.email,
      password: "",
      roleId: user.roleId,
      internalNote: user.internalNote ?? "",
      isActive: user.isActive,
    });
    setDrawerOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    const url = editing ? `/api/admin/users/${editing.id}` : "/api/admin/users";
    const method = editing ? "PATCH" : "POST";
    const payload: Record<string, unknown> = {
      name: form.name,
      email: form.email,
      roleId: form.roleId,
      internalNote: form.internalNote || null,
      isActive: form.isActive,
    };
    if (form.password) payload.password = form.password;

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save.");
      return;
    }

    toast.success(editing ? "User updated." : "User created.");
    setDrawerOpen(false);
    mutate();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/admin/users/${deleteTarget.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to delete.");
      setDeleteTarget(null);
      return;
    }
    toast.success("User deleted.");
    setDeleteTarget(null);
    mutate();
  }

  const canSave =
    form.name.trim() && form.email.trim() && form.roleId && (editing || form.password.length >= 8);

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        {statusFilter === "deleted" ? null : (
          <p className="text-[13px] text-[#6B685F]">
            {isLoading ? <ListCountSkeleton /> : `${total} user${total === 1 ? "" : "s"}`}
          </p>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            onClick={openCreate}
            size="lg"
            disabled={rolesLoading || roles.length === 0}
            variant="gradient"
            className="px-5"
          >
            <Plus className="h-4 w-4" />
            Add User
          </Button>
        </div>
      </div>

      {/* No status enum on this list — the bar carries the All/Deleted pair. */}
      <ManageFilterBar chips={[]} status={statusFilter} onStatusChange={setStatusFilter} showDeleted />

      {statusFilter === "deleted" ? (
        <DeletedItemsPanel
          apiBase="/api/admin/users"
          dataKey="users"
          getLabel={(u: UserRow) => u.name}
          getDetail={(u: UserRow) => u.email}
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
                <SortableHead sort={sort} sortKey="email">Email</SortableHead>
                <SortableHead sort={sort} sortKey="role">Role</SortableHead>
                <SortableHead sort={sort} sortKey="status">Status</SortableHead>
                <SortableHead sort={sort} sortKey="createdAt" defaultDir="desc">Created By</SortableHead>
                <SortableHead sort={sort} sortKey="updatedAt" defaultDir="desc">Updated By</SortableHead>
                <TableHead className="w-[100px]" />
              </TableRow>
            </TableHeader>
            <TableBody className={refetching ? "opacity-60 transition-opacity duration-200" : "transition-opacity duration-200"}>
              {isLoading ? <TableSkeletonRows columns={8} /> : null}
              {map(users, (u) => (
                <TableRow key={u.id} className="cursor-pointer" onClick={() => setViewTarget(u)}>
                  <TableCell className="text-[#6B685F] tabular-nums">{u.id}</TableCell>
                  <TableCell className="font-medium">{u.name}</TableCell>
                  <TableCell>{u.email}</TableCell>
                  <TableCell className="text-[#6B685F]">{u.role.name}</TableCell>
                  <TableCell>
                    {u.isActive ? (
                      <Badge className="bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]">Active</Badge>
                    ) : (
                      <Badge variant="secondary">Suspended</Badge>
                    )}
                  </TableCell>
                  <ActorCell name={u.createdByName} at={u.createdAt} />
                  <ActorCell name={u.updatedByName} at={u.updatedAt} />
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewTarget(u);
                      }}
                      aria-label={`View ${u.email}`}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={(e) => {
     e.stopPropagation();
     openEdit(u);
   }} aria-label={`Edit ${u.email}`}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && users.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-[13px] text-[#8A8598]">
                    No users yet.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <TablePagination pagination={pagination} label="users" />
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? "Edit User" : "Add User"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="space-y-1.5">
              <Label htmlFor="user-name" required>Name</Label>
              <Input id="user-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="user-email" required>Email</Label>
              <Input
                id="user-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="user-password" required={!editing}>{editing ? "New Password (optional)" : "Password"}</Label>
              <Input
                id="user-password"
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                autoComplete="new-password"
                placeholder={editing ? "Leave blank to keep current password" : "At least 8 characters"}
              />
            </div>
            <div className="space-y-1.5">
              <Label required>Role</Label>
              <Select
                value={form.roleId}
                onValueChange={(v) => v && setForm({ ...form, roleId: v })}
                items={Object.fromEntries(map(roles, (r) => [r.id, r.name]))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select a role" />
                </SelectTrigger>
                <SelectContent>
                  {map(roles, (r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-[#E4E1DA] px-3 py-2.5">
              <Label htmlFor="user-active" className="cursor-pointer">
                Active
              </Label>
              <Switch
                id="user-active"
                checked={form.isActive}
                onCheckedChange={(checked) => setForm({ ...form, isActive: checked })}
              />
            </div>
            <InternalNoteField
              id="user-internal-note"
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
            <AlertDialogTitle>Delete &ldquo;{deleteTarget?.email}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              They&apos;ll be signed out and can&apos;t log in until restored from Deleted Items.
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
        subtitle={viewTarget?.email}
        status={viewTarget ? userStatus(viewTarget) : null}
        onDelete={() => {
          setDeleteTarget(viewTarget);
          setViewTarget(null);
        }}
        fields={viewTarget ? userFields(viewTarget) : []}
      />
    </div>
  );
}

function userFields(u: UserRow): ViewField[] {
  return [
    { label: "Name", value: u.name },
    { label: "Email", value: u.email },
    { label: "Role", value: u.role.name },
    { label: "Internal Note", value: u.internalNote, wide: true },
    { label: "Created by", value: `${u.createdByName ?? "—"} · ${dateToShortDate(u.createdAt)}`, meta: true },
    { label: "Updated by", value: `${u.updatedByName ?? "—"} · ${dateToShortDate(u.updatedAt)}`, meta: true },
  ];
}

function userStatus(u: UserRow): ViewStatus {
  return u.isActive ? { label: "Active", tone: "positive" } : { label: "Suspended", tone: "neutral" };
}
