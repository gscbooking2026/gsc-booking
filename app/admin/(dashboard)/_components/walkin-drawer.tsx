"use client";

import { useState } from "react";
import { filter, find, includes, map, sortBy, sumBy } from "lodash-es";
import useSWR, { useSWRConfig } from "swr";
import { toast } from "sonner";
import { ChevronsUpDown, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Separator } from "@/components/ui/separator";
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
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { fetcher } from "@/lib/fetcher";
import { dateToHHMM } from "@/lib/time";
import { useConfirmClose } from "./confirm-close";
import { WALKIN_CUSTOMER_UUID } from "@/lib/walkin";
import { HourGridSkeleton, OptionsSkeleton } from "./table-skeleton";

/** Two-letter monogram for the picker rows — customers have no photos. */
function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

const FALLBACK_HOURS = Array.from({ length: 17 }, (_, i) => `${(i + 6).toString().padStart(2, "0")}:00`);

type Branch = { id: string; name: string };
type Court = { id: string; code: string; branch: { id: string; name: string } };
type Customer = { id: string; uuid: string; name: string; telegramId: string | null; creditBalance: string };
type HourSlot = {
  hour: string;
  fullCourtRate: string | null;
  perPersonRate: string | null;
  booking: { id: string; no: string; customerName: string } | null;
  block: { id: string; reason: string | null } | null;
};
type LiveCourtsSnapshot = { courts: { id: string; hours: HourSlot[] }[] };

type Prefill = { branchId?: string; courtId?: string; date?: string; hour?: string };

/** Just the slice of the booking detail this form re-seeds itself from. */
type EditableBooking = {
  id: string;
  no: string;
  status: string;
  pricingMode: "full_court" | "per_person";
  rateTier: RateTier;
  peopleCount: number;
  internalNote: string | null;
  customer: Customer;
  court: { id: string; branch: { id: string } };
  bookingSlots: { slotDate: string; hour: string }[];
};
type RateTier = "weekday" | "weekend" | "holiday";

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
    hours: prefill?.hour ? [prefill.hour] : ([] as string[]),
    pricingMode: "full_court" as "full_court" | "per_person",
    peopleCount: "1",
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
              selected ? "bg-[#1E3FBF] font-semibold text-white" : "cursor-pointer text-[#6B685F] hover:bg-[#F5F6F8]"
            }`}
          >
            {o.label}
          </button>
        );
      })}
      {options.length === 0 ? (
        <span className="px-2 py-1.5 text-[12.5px] text-[#8A8598]">Nothing to choose from</span>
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
  const { data: branchData, isLoading: branchesLoading } = useSWR<{ branches: Branch[] }>(
    "/api/admin/branches",
    fetcher,
  );
  const { data: courtData, isLoading: courtsLoading } = useSWR<{ courts: Court[] }>("/api/admin/courts", fetcher);
  const branches = branchData?.branches ?? [];
  const allCourts = courtData?.courts ?? [];

  const [form, setForm] = useState(() => emptyForm(prefill));
  const [customerQuery, setCustomerQuery] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const closeGuard = useConfirmClose(() => onOpenChange(false));
  const newCustomerCloseGuard = useConfirmClose(() => setNewCustomerOpen(false));
  const [newCustomer, setNewCustomer] = useState({ name: "", telegramId: "" });
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [saving, setSaving] = useState(false);
  const [seededBookingId, setSeededBookingId] = useState<string | null>(null);
  const { mutate: revalidate } = useSWRConfig();

  // Re-seed the form with the latest prefill each time the drawer opens. This is the
  // React-endorsed "adjust state during render" pattern (plain useState comparison,
  // not a ref or an effect) — the Sheet/SheetContent tree below must stay mounted for
  // the whole open+close lifecycle, or Base UI's exit transition gets interrupted and
  // leaves a stale overlay blocking clicks across the page.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(emptyForm(prefill));
      setCustomerQuery("");
      setSelectedCustomer(null);
      setNewCustomer({ name: "", telegramId: "" });
      setSeededBookingId(null);
    }
  }

  // In edit mode the real starting values only arrive with the fetch, so the form
  // is seeded a second time when they land — same adjust-during-render pattern,
  // keyed on the booking so reopening the drawer re-seeds from fresh data rather
  // than from whatever the last edit left behind.
  const { data: editData, isLoading: editLoading } = useSWR<{ booking: EditableBooking }>(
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
      date: editBooking.bookingSlots[0]?.slotDate.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
      rateTier: editBooking.rateTier,
      hours: sortBy(map(editBooking.bookingSlots, (s) => dateToHHMM(s.hour))),
      pricingMode: editBooking.pricingMode,
      peopleCount: String(editBooking.peopleCount),
      internalNote: editBooking.internalNote ?? "",
    });
  }
  const seeded = !editBookingId || seededBookingId === editBookingId;

  const { data: customerData, isLoading: customersLoading, mutate: mutateCustomers } = useSWR<{
    customers: Customer[];
  }>(open ? `/api/admin/customers?q=${encodeURIComponent(customerQuery)}` : null, fetcher);
  // The seeded walk-in placeholder is the usual pick for a counter booking, so it
  // sits at the top of the list and stands in until staff choose someone else.
  const customers = sortBy(customerData?.customers ?? [], (c) => (c.uuid === WALKIN_CUSTOMER_UUID ? 0 : 1));
  const walkinCustomer = find(customers, (c) => c.uuid === WALKIN_CUSTOMER_UUID);
  // Pin the default once the list arrives; holding the whole record (not just an
  // id) keeps the trigger labelled even when a search filters that row away.
  if (!selectedCustomer && walkinCustomer && !editBookingId) {
    setSelectedCustomer(walkinCustomer);
  }

  const courtsInBranch = form.branchId ? filter(allCourts, (c) => c.branch.id === form.branchId) : [];

  // Resolved rate + pricing mode (full court vs per person) + booked status for every
  // configured hour on the selected court/date — same data source as the Live Courts grid.
  const { data: snapshot } = useSWR<LiveCourtsSnapshot>(
    form.branchId && form.date
      ? `/api/admin/live-courts?date=${form.date}&branchId=${form.branchId}&rateTier=${form.rateTier}`
      : null,
    fetcher,
  );
  const resolvedHours = snapshot?.courts.find((c) => c.id === form.courtId)?.hours;
  // Until the snapshot lands, every hour would render rate-less and therefore
  // disabled — indistinguishable from "this court offers no pricing here". Show
  // placeholders instead of that lie.
  const hoursLoading = !!form.courtId && !!form.branchId && !!form.date && !resolvedHours;
  const hourSlots: HourSlot[] =
    resolvedHours ??
    map(FALLBACK_HOURS, (hour) => ({ hour, fullCourtRate: null, perPersonRate: null, booking: null, block: null }));

  function rateFor(h: HourSlot) {
    return form.pricingMode === "per_person" ? h.perPersonRate : h.fullCourtRate;
  }

  const selectedHourSlots = filter(hourSlots, (h) => includes(form.hours, h.hour));
  const people = Number(form.peopleCount) || 1;
  const priceLines = map(selectedHourSlots, (h) => {
    const rate = Number(rateFor(h)) || 0;
    return { hour: h.hour, rate, amount: form.pricingMode === "per_person" ? rate * people : rate };
  });
  const total = sumBy(priceLines, "amount");

  function toggleHour(hour: string) {
    setForm((f) => ({
      ...f,
      hours: includes(f.hours, hour) ? filter(f.hours, (h) => h !== hour) : sortBy([...f.hours, hour]),
    }));
  }

  function setPricingMode(mode: "full_court" | "per_person") {
    setForm((f) => ({
      ...f,
      pricingMode: mode,
      // Drop any selected hour that doesn't support the new mode.
      hours: filter(f.hours, (hour) => {
        const slot = find(hourSlots, (h) => h.hour === hour);
        return !!slot && !slot.block && (mode === "per_person" ? slot.perPersonRate : slot.fullCourtRate) != null;
      }),
    }));
  }

  /** Creating from here selects the new customer straight away — the whole point
   * of the shortcut is not making staff re-find who they just added. */
  async function handleCreateCustomer() {
    setCreatingCustomer(true);
    const res = await fetch("/api/admin/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newCustomer.name, telegramId: newCustomer.telegramId || null }),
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
    setNewCustomer({ name: "", telegramId: "" });
    setNewCustomerOpen(false);
    mutateCustomers();
    toast.success("Customer created.");
  }

  async function handleSave() {
    setSaving(true);
    const res = await fetch(editBookingId ? `/api/admin/bookings/${editBookingId}` : "/api/admin/bookings", {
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
        internalNote: form.internalNote || null,
      }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? (editBookingId ? "Failed to update booking." : "Failed to create booking."));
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
    <Sheet open={open} onOpenChange={closeGuard.handleOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{editBookingId ? `Edit Booking ${editBooking?.no ?? ""}`.trim() : "New Walk-in Booking"}</SheetTitle>
        </SheetHeader>
        <div className="space-y-4 px-4">
          <div className="space-y-1.5">
            <Label required>Customer</Label>
            <div className="flex items-center gap-2">
              <Popover open={customerPickerOpen} onOpenChange={setCustomerPickerOpen}>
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
                      <AvatarFallback>{initials(selectedCustomer?.name ?? "?")}</AvatarFallback>
                    </Avatar>
                    <span className="truncate text-[13px]">
                      {selectedCustomer?.name ?? "Select a customer"}
                    </span>
                  </span>
                  <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                </PopoverTrigger>
                <PopoverContent align="start" className="w-(--anchor-width) p-0">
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
                            <div key={i} className="flex items-center gap-2">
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
                            <AvatarFallback>{initials(c.name)}</AvatarFallback>
                          </Avatar>
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate text-[13px] font-medium">{c.name}</span>
                            <span className="truncate text-[11.5px] text-[#8A8598]">
                              {c.telegramId ? `@${c.telegramId}` : "No telegram"} · ${c.creditBalance} credit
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
                onChange={(branchId) => setForm({ ...form, branchId, courtId: "" })}
                options={map(branches, (b) => ({ value: b.id, label: b.name }))}
              />
            )}
          </div>

          <div className="space-y-1.5">
            <Label required>Court</Label>
            <Select
              value={form.courtId}
              onValueChange={(v) => v && setForm({ ...form, courtId: v })}
              items={Object.fromEntries(map(courtsInBranch, (c) => [c.id, c.code]))}
            >
              <SelectTrigger className="w-full" disabled={!form.branchId || courtsLoading}>
                <SelectValue
                  placeholder={
                    courtsLoading ? "Loading courts…" : form.branchId ? "Select a court" : "Select a branch first"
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
            <Label htmlFor="wi-date" required>Date</Label>
            <DatePicker
              value={form.date}
              onChange={(date) => setForm({ ...form, date, rateTier: defaultRateTierForDate(date) })}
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
              <Label htmlFor="wi-people" required>People</Label>
              <Input
                id="wi-people"
                type="number"
                min="1"
                step="1"
                value={form.peopleCount}
                onChange={(e) => setForm({ ...form, peopleCount: e.target.value })}
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label required>Time</Label>
            <p className="text-[11.5px] text-[#8A8598]">
              Hours shown grayed out don&apos;t offer {form.pricingMode === "per_person" ? "per-person" : "full-court"} pricing.
            </p>
            <div className="grid max-h-52 grid-cols-2 gap-2 overflow-y-auto rounded-lg border border-[#E4E1DA] p-3">
              {hoursLoading ? <HourGridSkeleton /> : map(hourSlots, (h) => {
                // The hours this very booking holds read as "booked" in the
                // snapshot; while editing it, they're the current selection.
                const booked = !!h.booking && h.booking.id !== editBookingId;
                // Blocked for maintenance from the Live Courts board. Without this the
                // hour looked open and priced here, and the booking only failed on save.
                const blocked = !!h.block;
                const rate = rateFor(h);
                const unsupported = rate == null;
                const disabled = booked || blocked || unsupported;
                const selected = includes(form.hours, h.hour);
                return (
                  <label
                    key={h.hour}
                    className={`flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[12.5px] ${
                      disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
                    }`}
                    title={
                      booked
                        ? `Booked — ${h.booking!.customerName} (${h.booking!.no})`
                        : blocked
                          ? `Blocked for maintenance${h.block!.reason ? ` — ${h.block!.reason}` : ""}`
                          : unsupported
                            ? `${h.hour} doesn't offer ${form.pricingMode === "per_person" ? "per-person" : "full-court"} pricing`
                            : undefined
                    }
                  >
                    <Checkbox checked={selected} disabled={disabled} onCheckedChange={() => toggleHour(h.hour)} />
                    <span className="flex-1">{h.hour}</span>
                    {blocked ? (
                      <span className="text-[10.5px] font-semibold uppercase text-pending-text">Blocked</span>
                    ) : rate ? (
                      <span className="text-[10.5px] font-semibold uppercase text-[#8A8598]">
                        ${rate}
                        {form.pricingMode === "per_person" ? "/person" : " full court"}
                      </span>
                    ) : null}
                  </label>
                );
              })}
              {!hoursLoading && hourSlots.length === 0 ? (
                <p className="col-span-2 text-[12px] text-[#8A8598]">No slot rules configured for this court.</p>
              ) : null}
            </div>
          </div>

          <Separator />

          <div className="space-y-1.5">
            <Label htmlFor="wi-note">Internal Note</Label>
            <Textarea
              id="wi-note"
              value={form.internalNote}
              onChange={(e) => setForm({ ...form, internalNote: e.target.value })}
              rows={2}
              placeholder="Staff-only, never shown to the customer"
            />
          </div>

          {priceLines.length > 0 ? (
            <div className="rounded-lg border border-[#E4E1DA] bg-[#F5F6F8] p-3">
              <div className="space-y-1.5">
                {map(priceLines, (line) => (
                  <div key={line.hour} className="flex items-center justify-between text-[12.5px] text-[#6B685F]">
                    <span>
                      {line.hour}
                      {form.pricingMode === "per_person" ? ` · $${line.rate} × ${people} people` : " · full court"}
                    </span>
                    <span className="font-medium text-[#16151F]">${line.amount.toFixed(2)}</span>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-[#E4E1DA] pt-2 text-[13.5px] font-bold">
                <span>Total</span>
                <span>${total.toFixed(2)}</span>
              </div>
            </div>
          ) : null}
        </div>
        <SheetFooter>
          <Button onClick={handleSave} disabled={saving || !canSave} variant="gradient">
            {saving ? "Saving…" : editLoading ? "Loading…" : "Save"}
          </Button>
        </SheetFooter>

        {closeGuard.confirmDialog}

        <Dialog open={newCustomerOpen} onOpenChange={newCustomerCloseGuard.handleOpenChange}>
          <DialogContent nested className="sm:max-w-[420px]">
            <DialogHeader className="pr-8">
              <DialogTitle className="text-[15px]">New Customer</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="wi-nc-name" required>Name</Label>
                <Input
                  id="wi-nc-name"
                  value={newCustomer.name}
                  onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wi-nc-telegram">Telegram ID</Label>
                <Input
                  id="wi-nc-telegram"
                  value={newCustomer.telegramId}
                  onChange={(e) => setNewCustomer({ ...newCustomer, telegramId: e.target.value })}
                  placeholder="Optional"
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                onClick={handleCreateCustomer}
                disabled={creatingCustomer || !newCustomer.name.trim()}
                variant="gradient"
              >
                {creatingCustomer ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>

            {newCustomerCloseGuard.confirmDialog}
          </DialogContent>
        </Dialog>
      </SheetContent>
    </Sheet>
  );
}
