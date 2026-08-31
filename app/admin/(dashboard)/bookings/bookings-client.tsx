"use client";

import { useState } from "react";
import { filter, includes, map, some } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Eye, Pencil, Plus } from "lucide-react";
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
import { TableSkeletonRows, ListCountSkeleton } from "../_components/table-skeleton";
import { ManageFilterBar, chipCounts, matchesQuery } from "../_components/manage-filter-bar";
import { SortableHead, useTableSort, type SortValue } from "../_components/table-sort";
import { TablePagination, useTablePagination } from "../_components/table-pagination";
import { dateToHHMM } from "@/lib/time";
import { formatEnum } from "@/lib/format";
import { WalkInDrawer } from "../_components/walkin-drawer";
import { EDITABLE_BOOKING_STATUSES } from "@/lib/core/bookings";
import { BookingDetailDialog } from "./booking-detail-dialog";

type Booking = {
  id: string;
  no: string;
  status: string;
  total: string;
  pricingMode: string;
  customer: { name: string };
  court: { code: string; branch: { name: string } };
  bookingSlots: { slotDate: string; hour: string }[];
  createdAt: string;
};

const STATUS_CHIPS = [
  { value: "confirmed", label: "Confirmed" },
  { value: "pending", label: "Pending" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "today", label: "Today" },
];

const STATUS_STYLES: Record<string, string> = {
  confirmed: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  completed: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  pending: "bg-[#FCEFD8] text-[#B5731B] hover:bg-[#FCEFD8]",
  cancelled: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
  expired: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
  failed: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
};

export function BookingsClient() {
  const { data, isLoading, mutate } = useSWR<{ bookings: Booking[] }>("/api/admin/bookings", fetcher, {
    onError: () => toast.error("Failed to load bookings."),
  });
  const allBookings = data?.bookings ?? [];

  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Booking | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  // "Today" sits in the same chip row as the statuses but filters on the slot
  // date instead — a booking made last week for tonight is what staff look for.
  const today = new Date().toISOString().slice(0, 10);
  const matchesChip = (b: Booking, chip: string) =>
    chip === "all" ||
    (chip === "today" ? some(b.bookingSlots, (s) => s.slotDate.slice(0, 10) === today) : b.status === chip);
  const searched = filter(allBookings, (b) =>
    matchesQuery(search, b.no, b.customer.name, b.court.code, b.court.branch.name),
  );
  const bookings = filter(searched, (b) => matchesChip(b, statusFilter));
  const counts = chipCounts(searched, STATUS_CHIPS, matchesChip);
  const filtered = statusFilter !== "all" || search.trim() !== "";
  const sort = useTableSort({ key: "id", dir: "desc" }, {
    id: "ID",
    no: "booking no.",
    customer: "customer",
    court: "court",
    slot: "date / time",
    total: "total",
    status: "status",
  });
  const sortedBookings = sort.apply(bookings, bookingSortValue);
  const pagination = useTablePagination(sortedBookings);

  async function handleCancel() {
    if (!cancelTarget) return;
    const res = await fetch(`/api/admin/bookings/${cancelTarget.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "cancelled" }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to cancel booking.");
      setCancelTarget(null);
      return;
    }
    toast.success("Booking cancelled — the slot is free again.");
    setCancelTarget(null);
    mutate();
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-[13px] text-[#6B685F]">
          {isLoading ? (
            <ListCountSkeleton />
          ) : filtered ? (
            `${bookings.length} of ${allBookings.length} bookings`
          ) : (
            `${bookings.length} booking${bookings.length === 1 ? "" : "s"}`
          )}
        </p>
        <Button onClick={() => setDrawerOpen(true)} size="lg" variant="gradient" className="px-5">
          <Plus className="h-4 w-4" />
          New Walk-in Booking
        </Button>
      </div>

      <ManageFilterBar
        chips={STATUS_CHIPS}
        status={statusFilter}
        onStatusChange={setStatusFilter}
        counts={counts}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search booking ID, customer…"
        meta={sort.summary}
      />

      <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <SortableHead sort={sort} sortKey="id" defaultDir="desc" className="w-[70px]">ID</SortableHead>
              <SortableHead sort={sort} sortKey="no">No.</SortableHead>
              <SortableHead sort={sort} sortKey="customer">Customer</SortableHead>
              <SortableHead sort={sort} sortKey="court">Court</SortableHead>
              <SortableHead sort={sort} sortKey="slot" defaultDir="desc">Date / Time</SortableHead>
              <SortableHead sort={sort} sortKey="total" defaultDir="desc">Total</SortableHead>
              <SortableHead sort={sort} sortKey="status">Status</SortableHead>
              <TableHead className="w-[160px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? <TableSkeletonRows columns={8} /> : null}
            {map(pagination.rows, (b) => (
              <TableRow key={b.id} className="cursor-pointer" onClick={() => setDetailId(b.id)}>
                <TableCell className="text-[#6B685F] tabular-nums">{b.id}</TableCell>
                <TableCell className="font-medium">{b.no}</TableCell>
                <TableCell>{b.customer.name}</TableCell>
                <TableCell className="text-[#6B685F]">
                  {b.court.branch.name} — {b.court.code}
                </TableCell>
                <TableCell className="text-[#6B685F]">
                  {b.bookingSlots.length > 0
                    ? `${b.bookingSlots[0].slotDate.slice(0, 10)} · ${map(b.bookingSlots, (s) => dateToHHMM(s.hour)).join(", ")}`
                    : "—"}
                </TableCell>
                <TableCell className="text-[#6B685F]">${b.total}</TableCell>
                <TableCell>
                  <Badge className={STATUS_STYLES[b.status] ?? ""}>{formatEnum(b.status)}</Badge>
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDetailId(b.id);
                    }}
                    aria-label={`View ${b.no}`}
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                  {isEditable(b.status) ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditId(b.id);
                      }}
                      aria-label={`Edit ${b.no}`}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  ) : null}
                  {b.status === "confirmed" ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCancelTarget(b);
                      }}
                    >
                      Cancel
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
            {!isLoading && bookings.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="py-10 text-center text-[13px] text-[#8A8598]">
                  {filtered ? "No bookings match these filters." : "No bookings yet."}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        <TablePagination pagination={pagination} label="bookings" />
      </div>

      <WalkInDrawer open={drawerOpen} onOpenChange={setDrawerOpen} onSaved={mutate} />

      <WalkInDrawer
        open={!!editId}
        onOpenChange={(open) => !open && setEditId(null)}
        onSaved={mutate}
        editBookingId={editId}
      />

      <BookingDetailDialog
        bookingId={detailId}
        onOpenChange={(open) => !open && setDetailId(null)}
        onEdit={(id) => {
          setDetailId(null);
          setEditId(id);
        }}
      />

      <AlertDialog open={!!cancelTarget} onOpenChange={(open) => !open && setCancelTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel booking {cancelTarget?.no}?</AlertDialogTitle>
            <AlertDialogDescription>
              This frees the slot for rebooking. No refund is issued automatically — use a manual credit
              adjustment on the customer&apos;s ledger if one is owed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep Booking</AlertDialogCancel>
            <AlertDialogAction onClick={handleCancel}>Cancel Booking</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function bookingSortValue(b: Booking, key: string): SortValue {
  switch (key) {
    case "no":
      return b.no;
    case "customer":
      return b.customer.name;
    case "court":
      return `${b.court.branch.name} ${b.court.code}`;
    case "slot":
      // The first slot is the booking's start — the row's date column reads from
      // it too, so sorting and display agree on a multi-hour booking.
      return b.bookingSlots[0]?.slotDate;
    case "total":
      return Number(b.total);
    case "status":
      return b.status;
    default:
      return Number(b.id);
  }
}

/** Mirrors the server rule in `updateBooking`. Every status is editable today; the
 *  indirection stays so the list and the detail dialog can't disagree if it narrows. */
function isEditable(status: string) {
  return includes(EDITABLE_BOOKING_STATUSES, status);
}
