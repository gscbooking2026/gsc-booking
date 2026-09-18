"use client";

import { type ReactNode, useState } from "react";
import { filter, find, includes, map, sortBy, sumBy } from "lodash-es";
import useSWR, { useSWRConfig } from "swr";
import { toast } from "sonner";
import { ChevronsUpDown, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { fetcher } from "@/lib/fetcher";
import {
  WALKIN_PAYMENT_METHOD_CODES,
  type WalkInPaymentMethodCode,
} from "@/lib/core/bookings";
import { formatCurrency } from "@/lib/format";
import {
  SESSION_DURATIONS_MINUTES,
  dateToHHMM,
  formatDurationMinutes,
  formatHourRanges,
  halfHoursFromStart,
} from "@/lib/time";
import { useConfirmClose } from "./confirm-close";
import { WALKIN_CUSTOMER_UUID } from "@/lib/walkin";
import { OptionsSkeleton } from "./table-skeleton";
import {
  SlotButton,
  cellHalfHours,
  isPastHour,
  mergeAdjacentCells,
  useNow,
  type SlotHour as LiveCourtsCell,
} from "../live-courts/shared";
import {
  CustomerFormFields,
  EMPTY_CUSTOMER_FORM,
  customerFormPayload,
  isCustomerFormValid,
} from "./customer-form";

/** Two-letter monogram for the picker rows — customers have no photos. */
function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

const FALLBACK_HOURS = Array.from({ length: 34 }, (_, i) => {
  const h = 6 + Math.floor(i / 2);
  const m = i % 2 === 0 ? "00" : "30";
  return `${h.toString().padStart(2, "0")}:${m}`;
});

type Branch = { id: string; name: string };
type Court = { id: string; code: string; branch: { id: string; name: string } };
type Customer = {
  id: string;
  uuid: string;
  name: string;
  telegramId: string | null;
  creditBalance: string;
};
// The raw half-hour breakdown the Live Courts snapshot always returns — same
// shape the board itself consumes, so `mergeAdjacentCells` works on it unchanged.
type HourSlot = LiveCourtsCell;
type LiveCourtsSnapshot = { courts: { id: string; hours: HourSlot[] }[] };

/** `hours` arrives already sorted from the board — it can carry a run of slots the
 *  staff picked out, not just the one they clicked. */
type Prefill = {
  branchId?: string;
  courtId?: string;
  date?: string;
  hours?: string[];
};

/** Just the slice of the booking detail this form re-seeds itself from. */
type EditableBooking = {
  id: string;
  no: string;
  status: string;
  pricingMode: "full_court" | "per_person";
  rateTier: RateTier;
  peopleCount: number;
  internalNote: string | null;
  paymentMethod: { code: string } | null;
  paymentReference: string | null;
  customer: Customer;
  court: { id: string; branch: { id: string } };
  bookingSlots: { slotDate: string; hour: string }[];
};
type RateTier = "weekday" | "weekend" | "holiday";
/** "" is "not recorded" — only reachable in edit mode, for a booking made
 *  before staff were asked how it was paid (or one made in the Mini App, which
 *  settles through ABA/credits and never has a counter method). */
type PaymentMethodChoice = WalkInPaymentMethodCode | "";

const PAYMENT_METHOD_LABELS: Record<WalkInPaymentMethodCode, string> = {
  cash: "Cash",
  khqr: "KHQR",
};

/** Built from the core list so the counter can never offer a method the write
 *  path would reject — spread first because that list is `as const`, and
 *  ButtonGroup takes a mutable array. */
const PAYMENT_METHOD_OPTIONS = [...WALKIN_PAYMENT_METHOD_CODES].map((code) => ({
  value: code as PaymentMethodChoice,
  label: PAYMENT_METHOD_LABELS[code],
}));

/** Saturday/Sunday default to "weekend"; staff pick "holiday" manually — it can't
 * be derived from the date alone. */
function defaultRateTierForDate(dateStr: string): RateTier {
  const day = new Date(`${dateStr}T00:00:00.000Z`).getUTCDay();
  return day === 0 || day === 6 ? "weekend" : "weekday";
}

function emptyForm(prefill?: Prefill) {
  const date = prefill?.date ?? new Date().toISOString().slice(0, 10);
  return {
    branchId: prefill?.branchId ?? "",
    courtId: prefill?.courtId ?? "",
    date,
    rateTier: defaultRateTierForDate(date),
    hours: prefill?.hours ? sortBy(prefill.hours) : ([] as string[]),
    pricingMode: "full_court" as "full_court" | "per_person",
    peopleCount: "1",
    // Cash is the overwhelming majority of counter payments, so a new booking
    // starts there rather than on an empty choice staff must clear before they
    // can save — walk-in speed over completeness.
    paymentMethod: "cash" as PaymentMethodChoice,
    paymentReference: "",
    internalNote: "",
  };
}

/** Segmented control for the short, always-visible choices (branch, pricing mode,
 * rate tier) — one tap instead of open-then-pick, and every option stays readable
 * at a glance. Longer lists (courts, customers) still belong in a Select. */
function ButtonGroup<T extends string>({
  value,
  onChange,
  options,
  disabled,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  disabled?: boolean;
}) {
  return (
    <div className="flex gap-0.5 rounded-lg border border-[#E4E1DA] p-0.5">
      {map(options, (o) => {
        const selected = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            title={o.label}
            disabled={disabled}
            aria-pressed={selected}
            onClick={() => onChange(o.value)}
            className={`min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              selected
                ? "bg-[#1E3FBF] font-semibold text-white"
                : "cursor-pointer text-[#6B685F] hover:bg-[#F5F6F8]"
            }`}
          >
            {o.label}
          </button>
        );
      })}
      {options.length === 0 ? (
        <span className="px-2 py-1.5 text-[12.5px] text-[#8A8598]">
          Nothing to choose from
        </span>
      ) : null}
    </div>
  );
}

export function WalkInDrawer({
  open,
  onOpenChange,
  onSaved,
  prefill,
  editBookingId,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
  prefill?: Prefill;
  /** Set to edit an existing booking instead of creating one. The form re-seeds
   *  itself from that booking; everything else about the drawer is identical,
   *  because "change this booking" is the same set of decisions as making it. */
  editBookingId?: string | null;
}) {
  const { data: branchData, isLoading: branchesLoading } = useSWR<{
    branches: Branch[];
  }>("/api/admin/branches", fetcher);
  const { data: courtData, isLoading: courtsLoading } = useSWR<{
    courts: Court[];
  }>("/api/admin/courts", fetcher);
  const branches = branchData?.branches ?? [];
  // Greys out an hour that's already elapsed today, same as the Live Courts board.
  const now = useNow();
  const allCourts = courtData?.courts ?? [];

  const [form, setForm] = useState(() => emptyForm(prefill));
  const [customerQuery, setCustomerQuery] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(
    null,
  );
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => onOpenChange(false));
  const newCustomerCloseGuard = useConfirmClose(() =>
    setNewCustomerOpen(false),
  );
  const [newCustomer, setNewCustomer] = useState(EMPTY_CUSTOMER_FORM);
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [saving, setSaving] = useState(false);
  const [seededBookingId, setSeededBookingId] = useState<string | null>(null);
  const { mutate: revalidate } = useSWRConfig();

  // Re-seed the form with the latest prefill each time the drawer opens. This is the
  // React-endorsed "adjust state during render" pattern (plain useState comparison,
  // not a ref or an effect) — the Dialog/DialogContent tree below must stay mounted for
  // the whole open+close lifecycle, or Base UI's exit transition gets interrupted and
  // leaves a stale overlay blocking clicks across the page.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(emptyForm(prefill));
      setCustomerQuery("");
      setSelectedCustomer(null);
      setNewCustomer(EMPTY_CUSTOMER_FORM);
      setSeededBookingId(null);
    }
  }

  // In edit mode the real starting values only arrive with the fetch, so the form
  // is seeded a second time when they land — same adjust-during-render pattern,
  // keyed on the booking so reopening the drawer re-seeds from fresh data rather
  // than from whatever the last edit left behind.
  const { data: editData, isLoading: editLoading } = useSWR<{
    booking: EditableBooking;
  }>(
    open && editBookingId ? `/api/admin/bookings/${editBookingId}` : null,
    fetcher,
    { onError: () => toast.error("Failed to load booking.") },
  );
  const editBooking = editData?.booking;
  if (editBooking && seededBookingId !== editBooking.id) {
    setSeededBookingId(editBooking.id);
    setSelectedCustomer(editBooking.customer);
    setForm({
      branchId: editBooking.court.branch.id,
      courtId: editBooking.court.id,
      date:
        editBooking.bookingSlots[0]?.slotDate.slice(0, 10) ??
        new Date().toISOString().slice(0, 10),
      rateTier: editBooking.rateTier,
      hours: sortBy(map(editBooking.bookingSlots, (s) => dateToHHMM(s.hour))),
      pricingMode: editBooking.pricingMode,
      peopleCount: String(editBooking.peopleCount),
      // Anything outside the counter's own two methods reads as "not recorded"
      // rather than being silently rewritten to Cash on the next save.
      paymentMethod: includes(
        WALKIN_PAYMENT_METHOD_CODES,
        editBooking.paymentMethod?.code,
      )
        ? (editBooking.paymentMethod!.code as WalkInPaymentMethodCode)
        : "",
      paymentReference: editBooking.paymentReference ?? "",
      internalNote: editBooking.internalNote ?? "",
    });
  }
  const seeded = !editBookingId || seededBookingId === editBookingId;

  const {
    data: customerData,
    isLoading: customersLoading,
    mutate: mutateCustomers,
  } = useSWR<{
    customers: Customer[];
  }>(
    open ? `/api/admin/customers?q=${encodeURIComponent(customerQuery)}` : null,
    fetcher,
  );
  // The seeded walk-in placeholder is the usual pick for a counter booking, so it
  // sits at the top of the list and stands in until staff choose someone else.
  const customers = sortBy(customerData?.customers ?? [], (c) =>
    c.uuid === WALKIN_CUSTOMER_UUID ? 0 : 1,
  );
  const walkinCustomer = find(
    customers,
    (c) => c.uuid === WALKIN_CUSTOMER_UUID,
  );
  // Pin the default once the list arrives; holding the whole record (not just an
  // id) keeps the trigger labelled even when a search filters that row away.
  if (!selectedCustomer && walkinCustomer && !editBookingId) {
    setSelectedCustomer(walkinCustomer);
  }

  const courtsInBranch = form.branchId
    ? filter(allCourts, (c) => c.branch.id === form.branchId)
    : [];

  // Resolved rate + pricing mode (full court vs per person) + booked status for every
  // configured hour on the selected court/date — same data source as the Live Courts grid.
  const { data: snapshot } = useSWR<LiveCourtsSnapshot>(
    form.branchId && form.date
      ? `/api/admin/live-courts?date=${form.date}&branchId=${form.branchId}&rateTier=${form.rateTier}`
      : null,
    fetcher,
  );
  const resolvedHours = snapshot?.courts.find(
    (c) => c.id === form.courtId,
  )?.hours;
  // Until the snapshot lands, every hour would render rate-less and therefore
  // disabled — indistinguishable from "this court offers no pricing here". Show
  // placeholders instead of that lie.
  const hoursLoading =
    !!form.courtId && !!form.branchId && !!form.date && !resolvedHours;
  const hourSlots: HourSlot[] =
    resolvedHours ??
    map(FALLBACK_HOURS, (hour) => ({
      hour,
      durationMinutes: 30 as const,
      fullCourtRate: null,
      perPersonRate: null,
      booking: null,
      block: null,
    }));

  function rateFor(h: HourSlot) {
    return form.pricingMode === "per_person"
      ? h.perPersonRate
      : h.fullCourtRate;
  }

  const selectedHourSlots = filter(hourSlots, (h) =>
    includes(form.hours, h.hour),
  );
  const people = Number(form.peopleCount) || 1;
  const priceLines = map(selectedHourSlots, (h) => {
    const rate = Number(rateFor(h)) || 0;
    return {
      hour: h.hour,
      rate,
      amount: form.pricingMode === "per_person" ? rate * people : rate,
    };
  });
  const total = sumBy(priceLines, "amount");

  // A session is a start time plus a duration — `form.hours` is just that run of
  // half-hour marks, derived rather than tracked separately, so there is exactly
  // one place a session's time lives.
  const sessionStart = form.hours[0] ?? null;
  const sessionDuration = form.hours.length * 30;

  /** Whether every half-hour block a start+duration combination would occupy is
   *  actually open, priced for the current pricing mode, and not already taken —
   *  used to disable durations that would run into something unavailable. */
  function sessionFits(start: string, durationMinutes: number) {
    return halfHoursFromStart(start, durationMinutes).every((hour) => {
      const slot = find(hourSlots, (h) => h.hour === hour);
      if (!slot) return false;
      const booked = !!slot.booking && slot.booking.id !== editBookingId;
      return !booked && !slot.block && rateFor(slot) != null;
    });
  }

  function setSessionStart(hour: string) {
    // Keep the current duration if it still fits from the new start; a fresh pick
    // (no duration chosen yet) defaults to a normal 1-hour session rather than
    // whatever the longest available run happens to be. Either way, if the
    // preferred length doesn't fit, fall back to the *shortest* duration that
    // does — never silently expand a session further than what was asked for.
    const preferred = sessionDuration > 0 ? sessionDuration : 60;
    const duration = sessionFits(hour, preferred)
      ? preferred
      : SESSION_DURATIONS_MINUTES.find((d) => sessionFits(hour, d));
    setForm((f) => ({
      ...f,
      hours: duration ? halfHoursFromStart(hour, duration) : [hour],
    }));
  }

  function setSessionDuration(durationMinutes: number) {
    if (!sessionStart) return;
    setForm((f) => ({
      ...f,
      hours: halfHoursFromStart(sessionStart, durationMinutes),
    }));
  }

  function halfSlotOk(hour: string) {
    const slot = find(hourSlots, (h) => h.hour === hour);
    if (!slot) return false;
    const booked = !!slot.booking && slot.booking.id !== editBookingId;
    return !booked && !slot.block && rateFor(slot) != null;
  }

  // Same cells the Live Courts board itself computes: adjacent same-status halves
  // merge into one 60-minute cell, but a genuinely mixed hour (one half open, the
  // other taken) splits into its two real halves instead of hiding the conflict
  // behind a single "looks open" cell.
  //
  // SlotButton always shows `fullCourtRate`, falling back to `perPersonRate` only
  // when it's null — that's the right default for the Live Courts board, which has
  // no pricing-mode concept, but here it meant the price never changed when
  // switching modes. Remapped so the grid always shows what the selected mode
  // actually charges.
  const displayCells = map(mergeAdjacentCells(hourSlots), (cell) => ({
    ...cell,
    fullCourtRate:
      form.pricingMode === "per_person"
        ? cell.perPersonRate
        : cell.fullCourtRate,
  }));

  const selectedHourPart = sessionStart ? sessionStart.slice(0, 2) : null;
  const selectedHalfPart = (sessionStart ? sessionStart.slice(3, 5) : "00") as
    | "00"
    | "30";

  function pickCell(cell: LiveCourtsCell) {
    // A past hour stays pickable (staff make backdated/corrective bookings), it
    // just reads as greyed out — only an actual booking or maintenance block
    // stops the click.
    if (cell.booking || cell.block) {
      toast.error(`${cell.hour} isn't available.`);
      return;
    }
    const halves = cellHalfHours(cell);
    // A split (30-minute) cell only ever offers its own half; a merged
    // 60-minute cell keeps the previously chosen half if it's one of the two.
    const preferred = `${halves[0].slice(0, 2)}:${selectedHalfPart}`;
    setSessionStart(halves.includes(preferred) ? preferred : halves[0]);
  }

  function pickSessionHalf(half: "00" | "30") {
    if (!selectedHourPart) return;
    setSessionStart(`${selectedHourPart}:${half}`);
  }

  function setPricingMode(mode: "full_court" | "per_person") {
    setForm((f) => ({
      ...f,
      pricingMode: mode,
      // A session that doesn't fully support the new mode is cleared rather than
      // trimmed — trimming would leave a gap in the middle of what has to stay one
      // contiguous run.
      hours: f.hours.every((hour) => {
        const slot = find(hourSlots, (h) => h.hour === hour);
        return (
          !!slot &&
          !slot.block &&
          (mode === "per_person" ? slot.perPersonRate : slot.fullCourtRate) !=
            null
        );
      })
        ? f.hours
        : [],
    }));
  }

  /** Creating from here selects the new customer straight away — the whole point
   * of the shortcut is not making staff re-find who they just added. */
  async function handleCreateCustomer() {
    setCreatingCustomer(true);
    const res = await fetch("/api/admin/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(customerFormPayload(newCustomer)),
    });
    setCreatingCustomer(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to create customer.");
      return;
    }

    const { customer } = await res.json();
    setSelectedCustomer(customer);
    setCustomerQuery("");
    setNewCustomer(EMPTY_CUSTOMER_FORM);
    setNewCustomerOpen(false);
    mutateCustomers();
    toast.success("Customer created.");
  }

  async function handleSave() {
    setSaving(true);
    const res = await fetch(
      editBookingId
        ? `/api/admin/bookings/${editBookingId}`
        : "/api/admin/bookings",
      {
        method: editBookingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courtId: form.courtId,
          date: form.date,
          hours: form.hours,
          pricingMode: form.pricingMode,
          rateTier: form.rateTier,
          customerId: selectedCustomer?.id,
          peopleCount: form.peopleCount,
          paymentMethod: form.paymentMethod || null,
          paymentReference: form.paymentReference.trim() || null,
          internalNote: form.internalNote || null,
        }),
      },
    );
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(
        body.error ??
          (editBookingId
            ? "Failed to update booking."
            : "Failed to create booking."),
      );
      return;
    }

    if (editBookingId) {
      // The detail dialog and a second pass through this drawer both read this
      // key; without dropping it they'd re-seed from the pre-edit copy.
      revalidate(`/api/admin/bookings/${editBookingId}`);
    }
    toast.success(editBookingId ? "Booking updated." : "Booking created.");
    onOpenChange(false);
    onSaved();
  }

  const canSave =
    form.courtId &&
    form.date &&
    form.hours.length > 0 &&
    selectedCustomer &&
    !hoursLoading &&
    seeded;

  return (
    <Dialog open={open} onOpenChange={closeGuard.handleOpenChange}>
      <DialogContent className="sm:max-w-[1040px]">
        <DialogHeader className="pr-8">
          <DialogTitle className="text-[15px]">
            {editBookingId
              ? `Edit Booking ${editBooking?.no ?? ""}`.trim()
              : "New Booking"}
          </DialogTitle>
        </DialogHeader>
        {/* 70 / 30: what is being booked on the left, how it is paid for on
            the right. A 10-column grid rather than a 7/3 fraction, so the left
            side keeps its own 3-up field grid without fighting a fractional
            parent. Stacks under lg — a counter tablet in portrait cannot carry
            two columns and still fit a full row of slot chips. */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-10">
          <section className="min-w-0 space-y-3 lg:col-span-7">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-3">
                <Label required>Customer</Label>
                <div className="flex items-center gap-2">
                  <Popover
                    open={customerPickerOpen}
                    onOpenChange={setCustomerPickerOpen}
                  >
                    <PopoverTrigger
                      render={
                        <Button
                          type="button"
                          variant="outline"
                          className="h-9 flex-1 justify-between px-2 font-normal"
                        />
                      }
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Avatar size="sm">
                          <AvatarFallback>
                            {initials(selectedCustomer?.name ?? "?")}
                          </AvatarFallback>
                        </Avatar>
                        <span className="truncate text-[13px]">
                          {selectedCustomer?.name ?? "Select a customer"}
                        </span>
                      </span>
                      <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                    </PopoverTrigger>
                    <PopoverContent
                      align="start"
                      className="w-(--anchor-width) p-0"
                    >
                      {/* Filtering happens server-side via ?q= — cmdk must not filter again. */}
                      <Command shouldFilter={false}>
                        <CommandInput
                          value={customerQuery}
                          onValueChange={setCustomerQuery}
                          placeholder="Search by name…"
                        />
                        <CommandList>
                          {customersLoading ? (
                            <div className="space-y-2 p-2">
                              {map([0, 1, 2], (i) => (
                                <div
                                  key={i}
                                  className="flex items-center gap-2"
                                >
                                  <Skeleton className="h-6 w-6 rounded-full" />
                                  <div className="flex-1 space-y-1">
                                    <Skeleton className="h-3 w-2/5" />
                                    <Skeleton className="h-2.5 w-3/5" />
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <CommandEmpty>No matching customers.</CommandEmpty>
                          )}
                          {map(customers, (c) => (
                            <CommandItem
                              key={c.id}
                              value={c.id}
                              data-checked={selectedCustomer?.id === c.id}
                              onSelect={() => {
                                setSelectedCustomer(c);
                                setCustomerPickerOpen(false);
                              }}
                            >
                              <Avatar size="sm">
                                <AvatarFallback>
                                  {initials(c.name)}
                                </AvatarFallback>
                              </Avatar>
                              <span className="flex min-w-0 flex-col">
                                <span className="truncate text-[13px] font-medium">
                                  {c.name}
                                </span>
                                <span className="truncate text-[11.5px] text-[#8A8598]">
                                  {c.telegramId
                                    ? `@${c.telegramId}`
                                    : "No telegram"}{" "}
                                  · {formatCurrency(c.creditBalance)} credit
                                </span>
                              </span>
                            </CommandItem>
                          ))}
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-9 w-9"
                    onClick={() => setNewCustomerOpen(true)}
                    aria-label="Add a new customer"
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label required>Branch</Label>
                {branchesLoading ? (
                  <OptionsSkeleton className="rounded-lg border border-[#E4E1DA] p-1.5" />
                ) : (
                  <ButtonGroup
                    value={form.branchId}
                    onChange={(branchId) =>
                      setForm({ ...form, branchId, courtId: "" })
                    }
                    options={map(branches, (b) => ({
                      value: b.id,
                      label: b.name,
                    }))}
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <Label required>Court</Label>
                <Select
                  value={form.courtId}
                  onValueChange={(v) => v && setForm({ ...form, courtId: v })}
                  items={Object.fromEntries(
                    map(courtsInBranch, (c) => [c.id, c.code]),
                  )}
                >
                  <SelectTrigger
                    className="w-full"
                    disabled={!form.branchId || courtsLoading}
                  >
                    <SelectValue
                      placeholder={
                        courtsLoading
                          ? "Loading courts…"
                          : form.branchId
                            ? "Select a court"
                            : "Select a branch first"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {map(courtsInBranch, (c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.code}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label required>Pricing Mode</Label>
                <ButtonGroup
                  value={form.pricingMode}
                  onChange={setPricingMode}
                  options={[
                    { value: "full_court" as const, label: "Full Court" },
                    { value: "per_person" as const, label: "Per Person" },
                  ]}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="wi-date" required>
                  Date
                </Label>
                <DatePicker
                  value={form.date}
                  onChange={(date) =>
                    setForm({
                      ...form,
                      date,
                      rateTier: defaultRateTierForDate(date),
                    })
                  }
                  className="w-full"
                />
              </div>

              <div className="space-y-1.5">
                <Label>Rate Tier</Label>
                <ButtonGroup
                  value={form.rateTier}
                  onChange={(rateTier) => setForm({ ...form, rateTier })}
                  options={[
                    { value: "weekday" as const, label: "Weekday" },
                    { value: "weekend" as const, label: "Weekend" },
                    { value: "holiday" as const, label: "Holiday" },
                  ]}
                />
              </div>
              {form.pricingMode === "per_person" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="wi-people" required>
                    People
                  </Label>
                  <Input
                    id="wi-people"
                    type="number"
                    min="1"
                    step="1"
                    value={form.peopleCount}
                    onChange={(e) =>
                      setForm({ ...form, peopleCount: e.target.value })
                    }
                  />
                </div>
              ) : null}

              <div className="space-y-1.5 sm:col-span-3">
                <Label required>Start Time</Label>
                <p className="text-[11.5px] text-[#8A8598]">
                  Same colours as Live Courts.
                </p>
                {hoursLoading ? (
                  <OptionsSkeleton count={8} />
                ) : displayCells.length === 0 ? (
                  <p className="text-[12px] text-[#8A8598]">
                    No slot rules configured for this court.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {/* Two half-hour chips plus the gap between them span exactly
                      one hour chip (44 + 6 + 44 = 94), so a split hour still
                      lines up with its neighbours — and both are wide enough for
                      a full "$12.00", where the old 74/35 truncated the cents. */}
                    {map(displayCells, (cell) => (
                      <div
                        key={cell.hour}
                        className={
                          cell.durationMinutes === 60 ? "w-23.5" : "w-11"
                        }
                      >
                        <SlotButton
                          slot={cell}
                          past={isPastHour(
                            form.date,
                            cell.hour,
                            now,
                            cell.durationMinutes,
                          )}
                          selected={cellHalfHours(cell).includes(
                            sessionStart ?? "",
                          )}
                          onClick={() => pickCell(cell)}
                        />
                      </div>
                    ))}
                  </div>
                )}
                <div className="inline-flex gap-0.5 rounded-lg border border-[#E4E1DA] p-0.5">
                  {(["00", "30"] as const).map((half) => {
                    const ok =
                      !!selectedHourPart &&
                      halfSlotOk(`${selectedHourPart}:${half}`);
                    const selected = selectedHalfPart === half;
                    // The real time, not a bare ":00"/":30" — on its own that read as
                    // unclear which hour it applied to.
                    const label = selectedHourPart
                      ? `${selectedHourPart}:${half}`
                      : `--:${half}`;
                    return (
                      <button
                        key={half}
                        type="button"
                        disabled={!ok}
                        onClick={() => pickSessionHalf(half)}
                        title={
                          !selectedHourPart
                            ? "Pick an hour first"
                            : !ok
                              ? `${label} isn't available`
                              : undefined
                        }
                        className={`w-20 rounded-md px-2.5 py-1.5 text-[12.5px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                          selected
                            ? "bg-[#1E3FBF] text-white"
                            : "cursor-pointer text-[#6B685F] hover:bg-[#F5F6F8]"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5 sm:col-span-3">
                <Label required>Duration</Label>
                <div className="flex flex-wrap gap-1.5">
                  {map(SESSION_DURATIONS_MINUTES, (duration) => {
                    const fits =
                      !!sessionStart && sessionFits(sessionStart, duration);
                    const selected = sessionDuration === duration;
                    return (
                      <button
                        key={duration}
                        type="button"
                        disabled={!fits}
                        onClick={() => setSessionDuration(duration)}
                        title={
                          !sessionStart
                            ? "Pick a start time first"
                            : !fits
                              ? "Runs into an unavailable time"
                              : undefined
                        }
                        className={`h-8 w-16 shrink-0 whitespace-nowrap rounded-md border text-center text-[12px] font-semibold ${
                          !fits
                            ? "cursor-not-allowed border-[#E4E1DA] text-[#8A8598] opacity-50"
                            : selected
                              ? "cursor-pointer border-[#1E3FBF] bg-[#1E3FBF] text-white"
                              : "cursor-pointer border-[#E4E1DA] text-[#16151F] hover:bg-[#F5F6F8]"
                        }`}
                      >
                        {formatDurationMinutes(duration)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5 sm:col-span-3">
                <Label htmlFor="wi-note">Internal Note</Label>
                <Textarea
                  id="wi-note"
                  value={form.internalNote}
                  onChange={(e) =>
                    setForm({ ...form, internalNote: e.target.value })
                  }
                  rows={2}
                  placeholder="Staff-only, never shown to the customer"
                />
              </div>
            </div>
          </section>

          {/* The money column, kept whole and to one side rather than trailing
              the form: staff read the method and the total back to the customer
              together, and a reference typed in beside the amount it belongs to
              is harder to mis-file than one buried under the slot picker. */}
          <section className="min-w-0 space-y-3 lg:col-span-3 lg:border-l lg:border-[#E4E1DA] lg:pl-5">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label required>Payment Method</Label>
                <ButtonGroup
                  value={form.paymentMethod}
                  onChange={(paymentMethod) =>
                    setForm({ ...form, paymentMethod })
                  }
                  options={PAYMENT_METHOD_OPTIONS}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="wi-payment-ref">
                  Reference / Transaction ID
                </Label>
                <Input
                  id="wi-payment-ref"
                  value={form.paymentReference}
                  onChange={(e) =>
                    setForm({ ...form, paymentReference: e.target.value })
                  }
                  placeholder="From the receipt"
                />
                {/* Spelled out rather than left to the label: a blank field on a
                    form full of required ones reads as something staff forgot. */}
                <p className="text-[11.5px] text-[#8A8598]">
                  Optional — the bank or KHQR transaction id, if you have the
                  receipt. Cash has none.
                </p>
              </div>

              {priceLines.length > 0 ? (
                <div className="rounded-lg border border-[#E4E1DA] bg-[#F5F6F8] p-3">
                  <div className="text-[12.5px] text-[#6B685F]">
                    {formatHourRanges(form.hours)} ·{" "}
                    {formatDurationMinutes(sessionDuration)}
                    {form.pricingMode === "per_person"
                      ? ` · ${people} people`
                      : " · full court"}
                  </div>
                  <div className="mt-2 flex items-center justify-between border-t border-[#E4E1DA] pt-2 text-[13.5px] font-bold">
                    <span>Total</span>
                    <span>{formatCurrency(total)}</span>
                  </div>
                </div>
              ) : (
                // The total is the last thing staff check before saving, so the
                // column says why it is missing rather than leaving a gap that
                // reads as $0.
                <p className="rounded-lg border border-dashed border-[#E4E1DA] p-3 text-[12px] text-[#8A8598]">
                  Pick a court and a time to see the total.
                </p>
              )}
            </div>
          </section>
        </div>
        <DialogFooter>
          <Button
            onClick={handleSave}
            disabled={saving || !canSave}
            variant="gradient"
          >
            {saving ? "Saving…" : editLoading ? "Loading…" : "Save"}
          </Button>
        </DialogFooter>

        {closeGuard.confirmDialog}

        <Dialog
          open={newCustomerOpen}
          onOpenChange={newCustomerCloseGuard.handleOpenChange}
        >
          <DialogContent nested className="sm:max-w-[520px]">
            <DialogHeader className="pr-8">
              <DialogTitle className="text-[15px]">New Customer</DialogTitle>
            </DialogHeader>
            {/* The full profile the Customers page collects — a customer added mid-booking
                shouldn't end up with a thinner record than one added from Customers. */}
            <div className="max-h-[65vh] overflow-y-auto px-0.5">
              <CustomerFormFields
                idPrefix="wi-nc"
                value={newCustomer}
                onChange={setNewCustomer}
              />
            </div>
            <DialogFooter>
              <Button
                onClick={handleCreateCustomer}
                disabled={creatingCustomer || !isCustomerFormValid(newCustomer)}
                variant="gradient"
              >
                {creatingCustomer ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>

            {newCustomerCloseGuard.confirmDialog}
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
