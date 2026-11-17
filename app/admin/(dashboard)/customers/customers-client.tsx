"use client";

import { useState } from "react";
import { map } from "lodash-es";
import { toast } from "sonner";
import { Eye, Pencil, Plus, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import { CUSTOMER_STATUSES } from "@/lib/core/customers";
import { dateToShortDate } from "@/lib/time";
import { formatCurrency, formatEnum } from "@/lib/format";
import {
  TableSkeletonRows,
  ListCountSkeleton,
} from "../_components/table-skeleton";
import { useConfirmClose } from "../_components/confirm-close";
import { ManageFilterBar } from "../_components/manage-filter-bar";
import { SortableHead, useTableSort } from "../_components/table-sort";
import { TablePagination } from "../_components/table-pagination";
import { RefreshBar } from "../_components/refresh-bar";
import { useDebouncedValue } from "../_components/use-debounced-value";
import { useServerList } from "../_components/use-server-list";
import {
  RecordViewDialog,
  type ViewField,
  type ViewStatus,
} from "../_components/record-view-dialog";
import { LedgerDialog } from "./ledger-dialog";
import {
  CustomerFormFields,
  EMPTY_CUSTOMER_FORM,
  GENDER_LABELS,
  customerFormPayload,
  customerFormValues,
  isCustomerFormValid,
} from "../_components/customer-form";

type Customer = {
  id: string;
  name: string;
  telegramId: string | null;
  phone: string | null;
  email: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  address: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  internalNote: string | null;
  creditBalance: string;
  status: (typeof CUSTOMER_STATUSES)[number];
  _count: { bookings: number };
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

/** `GET /api/admin/customers?limit=…` — one page plus the counts. */
type CustomerPage = {
  customers: Customer[];
  /** Every customer matching search + chip — what the pager pages through. */
  total: number;
  /** Per status over search alone, plus "all". */
  counts: Record<string, number>;
  /** Every customer, unfiltered. */
  overall: number;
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

/** Birthdays are the one date staff read as an age, so show both. */
function formatDob(iso: string | null) {
  if (!iso) return null;
  const dob = new Date(iso);
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const beforeBirthday =
    now.getUTCMonth() < dob.getUTCMonth() ||
    (now.getUTCMonth() === dob.getUTCMonth() &&
      now.getUTCDate() < dob.getUTCDate());
  if (beforeBirthday) age -= 1;
  return `${dob.toISOString().slice(0, 10)} · ${age} yrs`;
}

/** The Customers list, paged by the server (2026-11-02) — see useServerList. */
export function CustomersClient() {
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search.trim());
  const sort = useTableSort(
    { key: "id", dir: "desc" },
    {
      id: "ID",
      name: "customer",
      phone: "phone",
      telegram: "telegram",
      credit: "credit balance",
      bookings: "total bookings",
      status: "status",
    },
  );

  const { data, isLoading, mutate, pagination, refetching } =
    useServerList<CustomerPage>(
      "/api/admin/customers",
      { status: statusFilter, q: query, sort: sort.sort.key, dir: sort.sort.dir },
      "Failed to load customers.",
    );
  const customers = data?.customers ?? [];
  const total = data?.total ?? 0;
  const filtered = statusFilter !== "all" || query !== "";

  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => setDrawerOpen(false));
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState(EMPTY_CUSTOMER_FORM);
  const [saving, setSaving] = useState(false);

  const [ledgerCustomerId, setLedgerCustomerId] = useState<string | null>(null);
  const [viewTarget, setViewTarget] = useState<Customer | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_CUSTOMER_FORM);
    setDrawerOpen(true);
  }

  function openEdit(c: Customer) {
    setEditing(c);
    setForm(customerFormValues(c));
    setDrawerOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    const url = editing
      ? `/api/admin/customers/${editing.id}`
      : "/api/admin/customers";
    const res = await fetch(url, {
      method: editing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(customerFormPayload(form)),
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
            `${total} of ${data?.overall ?? 0} customers`
          ) : (
            `${total} customer${total === 1 ? "" : "s"} · Sorted by recent activity`
          )}
        </p>
        <Button
          onClick={openCreate}
          size="lg"
          variant="gradient"
          className="px-5"
        >
          <Plus className="h-4 w-4" />
          Add Customer
        </Button>
      </div>

      <ManageFilterBar
        chips={STATUS_CHIPS}
        status={statusFilter}
        onStatusChange={setStatusFilter}
        counts={data?.counts}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search name, phone, email…"
        meta={sort.summary}
      />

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
                Customer
              </SortableHead>
              <SortableHead sort={sort} sortKey="phone">
                Phone
              </SortableHead>
              <SortableHead sort={sort} sortKey="telegram">
                Telegram
              </SortableHead>
              <SortableHead
                sort={sort}
                sortKey="credit"
                defaultDir="desc"
                align="right"
              >
                Credit Balance
              </SortableHead>
              <SortableHead sort={sort} sortKey="bookings" defaultDir="desc">
                Total Bookings
              </SortableHead>
              <SortableHead sort={sort} sortKey="status">
                Status
              </SortableHead>
              <TableHead className="w-32.5" />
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
            {map(customers, (c) => (
              <TableRow
                key={c.id}
                className="cursor-pointer"
                onClick={() => setViewTarget(c)}
              >
                <TableCell className="text-[#6B685F] tabular-nums">
                  {c.id}
                </TableCell>
                <TableCell className="font-medium">
                  <div>{c.name}</div>
                  {c.email ? (
                    <div className="text-[11.5px] text-[#8A8598]">
                      {c.email}
                    </div>
                  ) : null}
                </TableCell>
                <TableCell className="text-[#6B685F]">
                  {c.phone ?? "—"}
                </TableCell>
                <TableCell className="text-[#6B685F]">
                  {c.telegramId ?? "—"}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">
                  {formatCurrency(c.creditBalance)}
                </TableCell>
                <TableCell className="text-[#6B685F]">
                  {c._count.bookings}
                </TableCell>
                <TableCell>
                  <Badge className={STATUS_STYLES[c.status] ?? ""}>
                    {formatEnum(c.status)}
                  </Badge>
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
                <TableCell
                  colSpan={8}
                  className="py-10 text-center text-[13px] text-[#8A8598]"
                >
                  {filtered
                    ? "No customers match these filters."
                    : "No customers yet."}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        <TablePagination pagination={pagination} label="customers" />
      </div>

      <Sheet open={drawerOpen} onOpenChange={closeGuard.handleOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>
              {editing ? `Edit ${editing.name}` : "Add Customer"}
            </SheetTitle>
          </SheetHeader>
          <div className="px-4">
            <CustomerFormFields
              idPrefix="cust"
              value={form}
              onChange={setForm}
            />
          </div>
          <SheetFooter>
            <Button
              onClick={handleSave}
              disabled={saving || !isCustomerFormValid(form)}
              variant="gradient"
            >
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
    {
      label: "Contact",
      value: c.emergencyContactName,
      section: "Emergency Contact",
    },
    {
      label: "Phone",
      value: c.emergencyContactPhone,
      section: "Emergency Contact",
    },
    {
      label: "Credit Balance",
      value: formatCurrency(c.creditBalance),
      section: "Activity",
    },
    {
      label: "Total Bookings",
      value: c._count.bookings.toString(),
      section: "Activity",
    },
    {
      label: "Internal Note",
      value: c.internalNote,
      wide: true,
      section: "Activity",
    },
    {
      label: "Created",
      value: `${dateToShortDate(c.createdAt)}${c.createdByName ? ` by ${c.createdByName}` : ""}`,
      meta: true,
    },
    {
      label: "Updated",
      value: `${dateToShortDate(c.updatedAt)}${c.updatedByName ? ` by ${c.updatedByName}` : ""}`,
      meta: true,
    },
  ];
}

function customerStatus(c: Customer): ViewStatus {
  if (c.status === "blocked") return { label: "Blocked", tone: "warning" };
  if (c.status === "inactive") return { label: "Inactive", tone: "neutral" };
  return { label: "Active", tone: "positive" };
}
