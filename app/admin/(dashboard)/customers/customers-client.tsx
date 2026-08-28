"use client";

import { useState } from "react";
import { filter, map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Eye, Pencil, Plus, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { DatePicker } from "@/components/ui/date-picker";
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
import { fetcher } from "@/lib/fetcher";
import { CUSTOMER_GENDERS, CUSTOMER_STATUSES } from "@/lib/core/customers";
import { dateToShortDate } from "@/lib/time";
import { formatEnum } from "@/lib/format";
import { TableSkeletonRows, ListCountSkeleton } from "../_components/table-skeleton";
import { useConfirmClose } from "../_components/confirm-close";
import { ManageFilterBar, chipCounts, matchesQuery } from "../_components/manage-filter-bar";
import { SortableHead, useTableSort, type SortValue } from "../_components/table-sort";
import { RecordViewDialog, type ViewField, type ViewStatus } from "../_components/record-view-dialog";
import { LedgerDialog } from "./ledger-dialog";

type Customer = {
  id: string;
  name: string;
  telegramId: string | null;
  phone: string | null;
  email: string | null;
  dateOfBirth: string | null;
  gender: (typeof CUSTOMER_GENDERS)[number] | null;
  address: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  note: string | null;
  creditBalance: string;
  status: (typeof CUSTOMER_STATUSES)[number];
  _count: { bookings: number };
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

const STATUS_CHIPS = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "blocked", label: "Blocked" },
];

const STATUS_STYLES: Record<string, string> = {
  active: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  inactive: "bg-[#EFEDE7] text-[#6B685F] hover:bg-[#EFEDE7]",
  blocked: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
};

const GENDER_LABELS: Record<string, string> = { male: "Male", female: "Female", other: "Other" };
const NO_GENDER = "__none__";

const EMPTY_FORM = {
  name: "",
  telegramId: "",
  phone: "",
  email: "",
  dateOfBirth: "",
  gender: NO_GENDER,
  address: "",
  emergencyContactName: "",
  emergencyContactPhone: "",
  note: "",
  status: "active" as (typeof CUSTOMER_STATUSES)[number],
};

/** Birthdays are the one date staff read as an age, so show both. */
function formatDob(iso: string | null) {
  if (!iso) return null;
  const dob = new Date(iso);
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const beforeBirthday =
    now.getUTCMonth() < dob.getUTCMonth() ||
    (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate());
  if (beforeBirthday) age -= 1;
  return `${dob.toISOString().slice(0, 10)} · ${age} yrs`;
}

export function CustomersClient() {
  const { data, isLoading, mutate } = useSWR<{ customers: Customer[] }>("/api/admin/customers", fetcher, {
    onError: () => toast.error("Failed to load customers."),
  });
  const allCustomers = data?.customers ?? [];

  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const matchesChip = (c: Customer, chip: string) => chip === "all" || c.status === chip;
  const searched = filter(allCustomers, (c) => matchesQuery(search, c.name, c.phone, c.email, c.telegramId));
  const customers = filter(searched, (c) => matchesChip(c, statusFilter));
  const counts = chipCounts(searched, STATUS_CHIPS, matchesChip);
  const filtered = statusFilter !== "all" || search.trim() !== "";
  const sort = useTableSort({ key: "id", dir: "desc" }, {
    id: "ID",
    name: "customer",
    phone: "phone",
    telegram: "telegram",
    credit: "credit balance",
    bookings: "total bookings",
    status: "status",
  });
  const sortedCustomers = sort.apply(customers, customerSortValue);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [ledgerCustomerId, setLedgerCustomerId] = useState<string | null>(null);
  const [viewTarget, setViewTarget] = useState<Customer | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDrawerOpen(true);
  }

  function openEdit(c: Customer) {
    setEditing(c);
    setForm({
      name: c.name,
      telegramId: c.telegramId ?? "",
      phone: c.phone ?? "",
      email: c.email ?? "",
      dateOfBirth: c.dateOfBirth ? c.dateOfBirth.slice(0, 10) : "",
      gender: c.gender ?? NO_GENDER,
      address: c.address ?? "",
      emergencyContactName: c.emergencyContactName ?? "",
      emergencyContactPhone: c.emergencyContactPhone ?? "",
      note: c.note ?? "",
      status: c.status,
    });
    setDrawerOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    const url = editing ? `/api/admin/customers/${editing.id}` : "/api/admin/customers";
    const res = await fetch(url, {
      method: editing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, gender: form.gender === NO_GENDER ? null : form.gender }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to save customer.");
      return;
    }

    toast.success(editing ? "Customer updated." : "Customer added.");
    setDrawerOpen(false);
    mutate();
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-[13px] text-[#6B685F]">
          {isLoading ? (
            <ListCountSkeleton />
          ) : filtered ? (
            `${customers.length} of ${allCustomers.length} customers`
          ) : (
            `${customers.length} customer${customers.length === 1 ? "" : "s"} · Sorted by recent activity`
          )}
        </p>
        <Button onClick={openCreate} size="lg" variant="gradient" className="px-5">
          <Plus className="h-4 w-4" />
          Add Customer
        </Button>
      </div>

      <ManageFilterBar
        chips={STATUS_CHIPS}
        status={statusFilter}
        onStatusChange={setStatusFilter}
        counts={counts}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search name, phone, email…"
        meta={sort.summary}
      />

      <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <SortableHead sort={sort} sortKey="id" defaultDir="desc" className="w-[70px]">ID</SortableHead>
              <SortableHead sort={sort} sortKey="name">Customer</SortableHead>
              <SortableHead sort={sort} sortKey="phone">Phone</SortableHead>
              <SortableHead sort={sort} sortKey="telegram">Telegram</SortableHead>
              <SortableHead sort={sort} sortKey="credit" defaultDir="desc">Credit Balance</SortableHead>
              <SortableHead sort={sort} sortKey="bookings" defaultDir="desc">Total Bookings</SortableHead>
              <SortableHead sort={sort} sortKey="status">Status</SortableHead>
              <TableHead className="w-32.5" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={8} /> : null}
            {map(sortedCustomers, (c) => (
              <TableRow key={c.id} className="cursor-pointer" onClick={() => setViewTarget(c)}>
                <TableCell className="text-[#6B685F] tabular-nums">{c.id}</TableCell>
                <TableCell className="font-medium">
                  <div>{c.name}</div>
                  {c.email ? <div className="text-[11.5px] text-[#8A8598]">{c.email}</div> : null}
                </TableCell>
                <TableCell className="text-[#6B685F]">{c.phone ?? "—"}</TableCell>
                <TableCell className="text-[#6B685F]">{c.telegramId ?? "—"}</TableCell>
                <TableCell className="font-semibold">${c.creditBalance}</TableCell>
                <TableCell className="text-[#6B685F]">{c._count.bookings}</TableCell>
                <TableCell>
                  <Badge className={STATUS_STYLES[c.status] ?? ""}>{formatEnum(c.status)}</Badge>
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={(e) => {
                      e.stopPropagation();
                      setLedgerCustomerId(c.id);
                    }}
                    aria-label={`Credit ledger for ${c.name}`}
                  >
                    <Wallet className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={(e) => {
                      e.stopPropagation();
                      openEdit(c);
                    }}
                    aria-label={`Edit ${c.name}`}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={(e) => {
                      e.stopPropagation();
                      setViewTarget(c);
                    }}
                    aria-label={`View ${c.name}`}
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!isLoading && customers.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="py-10 text-center text-[13px] text-[#8A8598]">
                  {filtered ? "No customers match these filters." : "No customers yet."}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{editing ? `Edit ${editing.name}` : "Add Customer"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            <div className="space-y-1.5">
              <Label htmlFor="cust-name" required>Name</Label>
              <Input id="cust-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cust-phone">Phone</Label>
                <Input
                  id="cust-phone"
                  inputMode="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="012 345 678"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cust-telegram">Telegram ID</Label>
                <Input
                  id="cust-telegram"
                  value={form.telegramId}
                  onChange={(e) => setForm({ ...form, telegramId: e.target.value })}
                  placeholder="Optional"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cust-email">Email</Label>
              <Input
                id="cust-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="Optional"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cust-dob">Date of Birth</Label>
                <DatePicker
                  value={form.dateOfBirth}
                  onChange={(dateOfBirth) => setForm({ ...form, dateOfBirth })}
                  className="w-full"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Gender</Label>
                <Select
                  value={form.gender}
                  onValueChange={(v) => v && setForm({ ...form, gender: v })}
                  items={{ [NO_GENDER]: "Not set", ...GENDER_LABELS }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_GENDER}>Not set</SelectItem>
                    {map(CUSTOMER_GENDERS, (g) => (
                      <SelectItem key={g} value={g}>
                        {GENDER_LABELS[g]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cust-address">Address</Label>
              <Textarea
                id="cust-address"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                rows={2}
                placeholder="Optional"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cust-ec-name">Emergency Contact</Label>
                <Input
                  id="cust-ec-name"
                  value={form.emergencyContactName}
                  onChange={(e) => setForm({ ...form, emergencyContactName: e.target.value })}
                  placeholder="Name"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cust-ec-phone">Emergency Phone</Label>
                <Input
                  id="cust-ec-phone"
                  inputMode="tel"
                  value={form.emergencyContactPhone}
                  onChange={(e) => setForm({ ...form, emergencyContactPhone: e.target.value })}
                  placeholder="Number to call"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Status</Label>
              <Select
                value={form.status}
                onValueChange={(v) =>
                  v && setForm({ ...form, status: v as (typeof CUSTOMER_STATUSES)[number] })
                }
                items={{ active: "Active", inactive: "Inactive", blocked: "Blocked" }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {map(CUSTOMER_STATUSES, (s) => (
                    <SelectItem key={s} value={s}>
                      {formatEnum(s)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11.5px] text-[#8A8598]">
                Blocked customers stay in the records but shouldn&apos;t be given new bookings.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cust-note">Internal Note</Label>
              <Textarea
                id="cust-note"
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
                rows={2}
                placeholder="Staff-only, never shown to the customer"
              />
            </div>
          </div>
          <SheetFooter>
            <Button onClick={handleSave} disabled={saving || !form.name.trim()} variant="gradient">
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
        subtitle="Customer"
        status={viewTarget ? customerStatus(viewTarget) : null}
        fields={viewTarget ? customerFields(viewTarget) : []}
      />

      <LedgerDialog
        customerId={ledgerCustomerId}
        onOpenChange={(open) => !open && setLedgerCustomerId(null)}
        onAdjusted={mutate}
      />
    </div>
  );
}

function customerFields(c: Customer): ViewField[] {
  return [
    { label: "Phone", value: c.phone },
    { label: "Telegram", value: c.telegramId },
    { label: "Email", value: c.email },
    { label: "Date of Birth", value: formatDob(c.dateOfBirth) },
    { label: "Gender", value: c.gender ? GENDER_LABELS[c.gender] : null },
    { label: "Address", value: c.address, wide: true },
    { label: "Contact", value: c.emergencyContactName, section: "Emergency Contact" },
    { label: "Phone", value: c.emergencyContactPhone, section: "Emergency Contact" },
    { label: "Credit Balance", value: `$${c.creditBalance}`, section: "Activity" },
    { label: "Total Bookings", value: c._count.bookings.toString(), section: "Activity" },
    { label: "Internal Note", value: c.note, wide: true, section: "Activity" },
    { label: "Created", value: `${dateToShortDate(c.createdAt)}${c.createdByName ? ` by ${c.createdByName}` : ""}`, meta: true },
    { label: "Updated", value: `${dateToShortDate(c.updatedAt)}${c.updatedByName ? ` by ${c.updatedByName}` : ""}`, meta: true },
  ];
}

function customerStatus(c: Customer): ViewStatus {
  if (c.status === "blocked") return { label: "Blocked", tone: "warning" };
  if (c.status === "inactive") return { label: "Inactive", tone: "neutral" };
  return { label: "Active", tone: "positive" };
}

function customerSortValue(c: Customer, key: string): SortValue {
  switch (key) {
    case "name":
      return c.name;
    case "phone":
      return c.phone;
    case "telegram":
      return c.telegramId;
    case "credit":
      return Number(c.creditBalance);
    case "bookings":
      return c._count.bookings;
    case "status":
      return c.status;
    default:
      return Number(c.id);
  }
}
