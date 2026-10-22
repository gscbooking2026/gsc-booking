"use client";

import { useEffect, useState } from "react";
import { includes, map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Eye, MapPin, Trophy } from "lucide-react";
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
import { fetcher } from "@/lib/fetcher";
import {
  TableSkeletonRows,
  ListCountSkeleton,
} from "../_components/table-skeleton";
import { ManageFilterBar } from "../_components/manage-filter-bar";
import { SortableHead, useTableSort } from "../_components/table-sort";
import {
  TablePagination,
  useServerPagination,
} from "../_components/table-pagination";
import { DateRangeFilter } from "../_components/date-range-filter";
import { FilterSelect } from "../_components/filter-select";
import { dateToHHMM, formatHourRanges } from "@/lib/time";
import { formatCurrency, formatEnum } from "@/lib/format";
import { WalkInDrawer } from "../_components/walkin-drawer";
import { EDITABLE_BOOKING_STATUSES } from "@/lib/core/bookings";
import { BookingDetailDialog } from "./booking-detail-dialog";
import { CancelBookingDialog } from "../_components/cancel-booking-dialog";
import { RefreshBar } from "../_components/refresh-bar";
import { cn } from "@/lib/utils";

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
  modifiedTo: { id: string } | null;
};

const STATUS_CHIPS = [
  { value: "paid", label: "Paid" },
  { value: "unpaid", label: "Unpaid" },
  { value: "pending", label: "Pending" },
  { value: "cancelled", label: "Cancelled" },
  { value: "failed", label: "Failed" },
  { value: "today", label: "Today" },
];

const STATUS_STYLES: Record<string, string> = {
  paid: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  completed: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  pending: "bg-[#FCEFD8] text-[#B5731B] hover:bg-[#FCEFD8]",
  unpaid: "bg-[#FCEFD8] text-[#B5731B] hover:bg-[#FCEFD8]",
  cancelled: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
  expired: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
  failed: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
};

/** Failed and cancelled bookings show when they were made in Date / Time,
 *  not the slot they held. */
const CREATED_AT_STATUSES = ["failed", "cancelled"];

// Built from parts so the date reads YYYY-MM-DD, like the slot dates in the
// same column, and the time is 12-hour like the slot ranges ("6:00 PM").
const CREATED_AT = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Phnom_Penh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function formatCreatedAt(iso: string) {
  const parts = Object.fromEntries(
    map(CREATED_AT.formatToParts(new Date(iso)), (p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} · ${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
}

type BookingPage = {
  bookings: Booking[];
  /** Rows matching every filter — what the pager pages through. */
  total: number;
  /** Per chip, over search + date range (see listBookingsPage). */
  counts: Record<string, number>;
  /** Every booking, unfiltered. */
  overall: number;
  /** The Branch and Sport filters' options. */
  branches: { id: string; name: string }[];
  sports: { id: string; name: string }[];
};

/** Waits for typing to pause before the value moves on, so search asks the
 *  server once per word rather than once per keystroke. */
function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

/**
 * The Bookings list, paged by the server (2026-10-13): filters, sort and
 * paging all go to `GET /api/admin/bookings?limit=…&offset=…`, and only the
 * page on screen is ever loaded. The date range is the created date.
 */
export function BookingsClient() {
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [created, setCreated] = useState({ from: "", to: "" });
  const [branch, setBranch] = useState("all");
  const [sport, setSport] = useState("all");
  const [editId, setEditId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Booking | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  /** Row click and the eye both land here: the edit drawer, or the read-only
   *  detail dialog if the status can't be edited. */
  const openBooking = (b: Booking) => {
    if (isEditable(b)) setEditId(b.id);
    else setDetailId(b.id);
  };

  const query = useDebouncedValue(search.trim());
  const sort = useTableSort(
    { key: "id", dir: "desc" },
    {
      id: "ID",
      no: "booking no.",
      customer: "customer",
      court: "court",
      slot: "date / time",
      total: "total",
      status: "status",
    },
  );

  const { from, to } = created;
  const filters = {
    status: statusFilter,
    q: query,
    ...(branch !== "all" ? { branchId: branch } : {}),
    ...(sport !== "all" ? { sportId: sport } : {}),
    ...(from ? { createdFrom: from } : {}),
    ...(to ? { createdTo: to } : {}),
    sort: sort.sort.key,
    dir: sort.sort.dir,
  };
  // Total and the reset key come from the last answer, so the pager is sized
  // before this render's key is built — see useServerPagination.
  const [knownTotal, setKnownTotal] = useState(0);
  const pagination = useServerPagination(knownTotal, JSON.stringify(filters));

  const { data, isLoading, isValidating, mutate } = useSWR<BookingPage>(
    `/api/admin/bookings?${new URLSearchParams({
      ...filters,
      limit: String(pagination.limit),
      offset: String(pagination.offset),
    })}`,
    fetcher,
    {
      // The old page stays up while the next loads — no skeleton flash on
      // every page turn or keystroke.
      keepPreviousData: true,
      onError: () => toast.error("Failed to load bookings."),
    },
  );
  if (data && data.total !== knownTotal) setKnownTotal(data.total);

  const bookings = data?.bookings ?? [];
  // A page turn, filter or sort fetching while the old rows stay up
  // (keepPreviousData). The very first load has the skeleton rows instead.
  const refetching = isValidating && !isLoading;
  const total = data?.total ?? 0;
  const filtered =
    statusFilter !== "all" ||
    query !== "" ||
    branch !== "all" ||
    sport !== "all" ||
    !!from ||
    !!to;

  return (
    <div>
      <div className="mb-4">
        <p className="text-[13px] text-[#6B685F]">
          {isLoading ? (
            <ListCountSkeleton />
          ) : filtered ? (
            `${total} of ${data?.overall ?? 0} bookings`
          ) : (
            `${total} booking${total === 1 ? "" : "s"}`
          )}
        </p>
      </div>

      <ManageFilterBar
        chips={STATUS_CHIPS}
        status={statusFilter}
        onStatusChange={setStatusFilter}
        counts={data?.counts}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search booking ID, customer…"
        searchExtra={
          <>
            <FilterSelect
              value={branch}
              onChange={setBranch}
              allValue="all"
              allLabel="All branches"
              icon={MapPin}
              options={data?.branches ?? []}
            />
            <FilterSelect
              value={sport}
              onChange={setSport}
              allValue="all"
              allLabel="All sports"
              icon={Trophy}
              options={data?.sports ?? []}
            />
            <DateRangeFilter
              label="Created"
              value={created}
              onChange={setCreated}
            />
          </>
        }
        meta={sort.summary}
      />

      <div
        className="relative overflow-hidden rounded-xl border border-[#E4E1DA] bg-white"
        aria-busy={isLoading || refetching}
      >
        {/* The admin's refresh bar, pinned to the table card rather than the
            window — it's the table that is loading. */}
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
              <SortableHead sort={sort} sortKey="no">
                No.
              </SortableHead>
              <SortableHead sort={sort} sortKey="customer">
                Customer
              </SortableHead>
              <SortableHead sort={sort} sortKey="court">
                Court
              </SortableHead>
              <SortableHead sort={sort} sortKey="slot" defaultDir="desc">
                Date / Time
              </SortableHead>
              <SortableHead sort={sort} sortKey="total" defaultDir="desc" align="right">
                Total
              </SortableHead>
              <SortableHead sort={sort} sortKey="status">
                Status
              </SortableHead>
              <TableHead className="w-[160px]" />
            </TableRow>
          </TableHeader>
          <TableBody
            className={cn(
              "transition-opacity duration-200",
              refetching && "opacity-60",
            )}
          >
            {isLoading ? <TableSkeletonRows columns={8} /> : null}
            {map(bookings, (b) => (
              <TableRow
                key={b.id}
                className="cursor-pointer"
                onClick={() => openBooking(b)}
              >
                <TableCell className="text-[#6B685F] tabular-nums">
                  {b.id}
                </TableCell>
                <TableCell className="font-medium">{b.no}</TableCell>
                <TableCell>{b.customer.name}</TableCell>
                <TableCell className="text-[#6B685F]">
                  {b.court.branch.name} — {b.court.code}
                </TableCell>
                <TableCell className="text-[#6B685F]">
                  {includes(CREATED_AT_STATUSES, b.status)
                    ? formatCreatedAt(b.createdAt)
                    : b.bookingSlots.length > 0
                      ? `${b.bookingSlots[0].slotDate.slice(0, 10)} · ${formatHourRanges(map(b.bookingSlots, (s) => dateToHHMM(s.hour)))}`
                      : "—"}
                </TableCell>
                <TableCell className="text-right text-[#6B685F] tabular-nums">
                  {formatCurrency(b.total)}
                </TableCell>
                <TableCell>
                  <Badge className={STATUS_STYLES[b.status] ?? ""}>
                    {formatEnum(b.status)}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
                  {/* Same as the row click: the walk-in drawer in edit mode. */}
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={(e) => {
                      e.stopPropagation();
                      openBooking(b);
                    }}
                    aria-label={`View ${b.no}`}
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                  {/* {b.status === "paid" ? (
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
                  ) : null} */}
                </TableCell>
              </TableRow>
            ))}
            {!isLoading && bookings.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={8}
                  className="py-10 text-center text-[13px] text-[#8A8598]"
                >
                  {filtered
                    ? "No bookings match these filters."
                    : "No bookings yet."}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        <TablePagination pagination={pagination} label="bookings" />
      </div>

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
        onCancelled={mutate}
      />

      <CancelBookingDialog
        booking={cancelTarget}
        onOpenChange={(open) => !open && setCancelTarget(null)}
        onCancelled={mutate}
      />
    </div>
  );
}

/** Mirrors the server rule in `updateBooking`: every status, except a
 *  booking a customer change replaced (2026-10-16). */
function isEditable(b: { status: string; modifiedTo: { id: string } | null }) {
  return !b.modifiedTo && includes(EDITABLE_BOOKING_STATUSES, b.status);
}
