"use client";

import { useState, type SyntheticEvent } from "react";
import { filter, find, includes, map, sortBy, sumBy } from "lodash-es";
import useSWR, { useSWRConfig } from "swr";
import { toast } from "sonner";
import { ChevronDown, ChevronsUpDown, History, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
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
import { BookingStatusBadge } from "./booking-status-badge";
import {
  ChangeHistoryDialog,
  type BookingModificationRow,
} from "./change-history-dialog";
import { fetcher } from "@/lib/fetcher";
import {
  WALKIN_CREDIT_METHOD_CODE,
  WALKIN_PAY_LATER_CODE,
  WALKIN_PAYMENT_METHOD_CODES,
  WALKIN_SETTLEMENT_METHOD_CODES,
  isUnpaidBooking,
  type WalkInPaymentMethodCode,
  type WalkInSettlementMethodCode,
} from "@/lib/core/bookings";
import { formatCurrency, formatEnum, formatSignedCurrency } from "@/lib/format";
import { roundToCents } from "@/lib/core/money";
import {
  SESSION_DURATIONS_MINUTES,
  dateToHHMM,
  formatDurationMinutes,
  formatHourRanges,
  halfHoursFromStart,
} from "@/lib/time";
import { useConfirmClose } from "./confirm-close";
import { WALKIN_CUSTOMER_UUID } from "@/lib/walkin";
import { OptionsSkeleton, TextSkeleton } from "./table-skeleton";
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

/**
 * Whether staff may cancel a booking in this status from the drawer.
 *
 * Only `confirmed`, because only a confirmed booking is actually holding its
 * court hours. `cancelled`/`expired`/`failed` have already handed their slots
 * back — cancelling one again would hand its coupon use back a second time.
 * A Mini App `pending` booking is an ABA hold that `expireStaleBookingHolds`
 * owns releasing, so a staff cancel racing that sweep is two writers fighting
 * over the same slot rows. A staff "Pay later" booking is `unpaid`
 * (2026-10-01) — it holds its court until staff act, so staff may cancel it.
 *
 * An allow-list, not a deny-list: a status added later must not become
 * cancellable merely by being unlisted.
 */
export function canCancelBooking(status: string | undefined): boolean {
  return status === "paid" || status === "unpaid";
}

/**
 * What a NEW booking sends for payment (2026-09-29). Payment Method is
 * required again, unless staff switch on "Book Now, Pay on Arrival": the
 * customer pays when they arrive, so the drawer sends no method ("") and
 * it goes out as the server's explicit `pay_later` — saved unpaid and settled
 * later with Mark as Paid. With credit, the method (or pay later) covers only
 * what the credit doesn't.
 */
export function createPaymentFields({
  paymentMethod,
  payingWithCredit,
  needsRemainder,
}: {
  paymentMethod: PaymentMethodChoice;
  payingWithCredit: boolean;
  needsRemainder: boolean;
}): { paymentMethod: string; remainderPaymentMethod: string | null } {
  const counter = paymentMethod || WALKIN_PAY_LATER_CODE;
  if (!payingWithCredit)
    return { paymentMethod: counter, remainderPaymentMethod: null };
  return {
    paymentMethod: WALKIN_CREDIT_METHOD_CODE,
    remainderPaymentMethod: needsRemainder ? counter : null,
  };
}

/**
 * The payment half of a NEW booking's save (2026-10-01). Pay on arrival is the
 * default: with "Pay now" off the booking goes out as `pay_later` and nothing
 * else about payment is sent — the promo, credit, method and reference are
 * hidden then, so a value typed before switching off must not be saved
 * unseen. Promo and credit can still be applied at Mark as Paid.
 */
export function newBookingPayment({
  payNow,
  paymentMethod,
  payingWithCredit,
  needsRemainder,
  creditAmount,
  redeemCode,
  paymentReference,
}: {
  payNow: boolean;
  paymentMethod: PaymentMethodChoice;
  payingWithCredit: boolean;
  needsRemainder: boolean;
  creditAmount: number | null;
  redeemCode: string | null;
  paymentReference: string | null;
}) {
  if (!payNow) {
    return {
      ...createPaymentFields({
        paymentMethod: "",
        payingWithCredit: false,
        needsRemainder: false,
      }),
      creditAmount: null,
      redeemCode: null,
      paymentReference: null,
    };
  }
  return {
    ...createPaymentFields({ paymentMethod, payingWithCredit, needsRemainder }),
    creditAmount,
    redeemCode,
    paymentReference,
  };
}

/**
 * The New Booking summary lines (2026-10-01): "Court 1 · 1h × $12 = $12", one
 * line per rate in session order. Slot rates are per half hour (live-courts
 * halves the hourly rate), so the line shows the hourly rate staff quote.
 */
export function rateSummaryLines(
  halfHourRates: number[],
  people: number,
): { minutes: number; hourlyRate: number; people: number; amount: number }[] {
  const lines: {
    minutes: number;
    hourlyRate: number;
    people: number;
    amount: number;
  }[] = [];
  for (const rate of halfHourRates) {
    const hourlyRate = roundToCents(rate * 2);
    const line = find(lines, (l) => l.hourlyRate === hourlyRate);
    if (line) {
      line.minutes += 30;
      line.amount = roundToCents(line.amount + rate * people);
    } else {
      lines.push({
        minutes: 30,
        hourlyRate,
        people,
        amount: roundToCents(rate * people),
      });
    }
  }
  return lines;
}

/** Mark as Paid (2026-09-25): what is due after a promo code, credit spent
 *  when the booking was made, and credit spent now — the amount credit can
 *  cover (`dueBeforeCredit`) and what the counter method collects (`dueNow`).
 *  The server re-judges all of it. */
export function markPaidSummary({
  total,
  creditUsedBefore,
  promoDiscount,
  creditNow,
}: {
  total: number;
  creditUsedBefore: number;
  promoDiscount: number;
  creditNow: number;
}): { dueBeforeCredit: number; dueNow: number } {
  const dueBeforeCredit = roundToCents(
    Math.max(total - promoDiscount - creditUsedBefore, 0),
  );
  return {
    dueBeforeCredit,
    dueNow: roundToCents(Math.max(dueBeforeCredit - creditNow, 0)),
  };
}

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
  createdBy: string | null;
  /** When the booking was created, and the staff member's name (resolved
   *  by getBooking) — shown under the title. */
  createdAt: string | null;
  createdByName: string | null;
  pricingMode: "full_court" | "per_person";
  rateTier: RateTier;
  peopleCount: number;
  internalNote: string | null;
  paymentMethod: { code: string } | null;
  paymentReference: string | null;
  // The discount already granted. An edit keeps it as a fixed amount rather
  // than re-running the coupon (see `updateBooking`), so the drawer has to
  // apply the same number or its total disagrees with what gets saved.
  discountTotal: string;
  // The saved total, before this edit — what "Pay more"/"Refund" is measured
  // against when staff change the session.
  total: string;
  coupon: { redeemCode: string } | null;
  customer: Customer;
  // Money already taken against this booking, read-only here — an edit never
  // re-settles (see `payingWithCredit`), so these only inform the summary.
  payments: {
    id: string;
    paymentMethod: { name: string };
    amount: string;
    status: string;
  }[];
  creditHistoryLogs: { id: string; action: string; amount: string }[];
  paymentAllocations: {
    id: string;
    amount: string;
    status: string;
    paymentMethod: { code: string; name: string };
  }[];
  court: { id: string; branch: { id: string } };
  bookingSlots: { slotDate: string; hour: string }[];
  /** Mini App changes, newest first (getBooking). */
  modifications: BookingModificationRow[];
};
type RateTier = "weekday" | "weekend" | "holiday";
/** "" is "not recorded" — only reachable in edit mode, for a booking made
 *  before staff were asked how it was paid. Mini App bookings record `khqr`
 *  or `credits` from the payment waterfall (see createCustomerBooking). */
type PaymentMethodChoice = WalkInSettlementMethodCode | "";

const PAYMENT_METHOD_LABELS: Record<WalkInPaymentMethodCode, string> = {
  cash: "Cash",
  khqr: "KHQR",
};

/** Only the money-at-the-desk methods. Credit isn't one of the choices: it is
 *  the separate "Credit" switch, and this group then picks how whatever
 *  the balance didn't cover is collected. Built from the core list so the
 *  counter can never offer a method the write path would reject — spread
 *  first because that list is `as const`, and ButtonGroup takes a mutable
 *  array. */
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
    // Cash by default (2026-10-01) — the usual counter payment once
    // `payNow` is on. Ignored while paying on arrival.
    paymentMethod: "cash" as PaymentMethodChoice,
    // New booking only (2026-10-01): pay on arrival is the default — saved
    // unpaid, settled with Mark as Paid. "Pay now" reveals the payment fields.
    payNow: false,
    // Off until staff tick it, so a customer's balance is only ever spent on
    // purpose. When on, `paymentMethod` becomes how the part credit didn't
    // cover is collected.
    applyCredit: false,
    // The credit amount field (2026-09-25): at max by default, following
    // the max as the total changes, until staff type their own amount.
    creditAtMax: true,
    creditInput: "",
    paymentReference: "",
    internalNote: "",
  };
}

/**
 * The form an existing booking seeds — and what Discard restores, so "throw
 * away my edits" can never drift from "what was loaded".
 */
export function formFromBooking(
  booking: EditableBooking,
): ReturnType<typeof emptyForm> {
  return {
    branchId: booking.court.branch.id,
    courtId: booking.court.id,
    date:
      booking.bookingSlots[0]?.slotDate.slice(0, 10) ??
      new Date().toISOString().slice(0, 10),
    rateTier: booking.rateTier,
    hours: sortBy(map(booking.bookingSlots, (s) => dateToHHMM(s.hour))),
    pricingMode: booking.pricingMode,
    peopleCount: String(booking.peopleCount),
    // Anything outside the counter's own two methods reads as "not recorded"
    // rather than being silently rewritten to Cash on the next save.
    // Matched against the full settlement list, `credits` included. Matching
    // only the two counter methods meant a credit-paid booking re-seeded as
    // "not recorded" and the next save wiped the record of how it was paid.
    paymentMethod: includes(
      WALKIN_SETTLEMENT_METHOD_CODES,
      booking.paymentMethod?.code,
    )
      ? (booking.paymentMethod!.code as WalkInSettlementMethodCode)
      : "",
    // An edit never re-settles, so there is nothing to tick — a booking
    // already paid with credit keeps `credits` above instead.
    applyCredit: false,
    payNow: false,
    creditAtMax: true,
    creditInput: "",
    paymentReference: booking.paymentReference ?? "",
    internalNote: booking.internalNote ?? "",
  };
}

const CREATED_AT = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Phnom_Penh",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});

/**
 * The Edit Booking subtitle (2026-09-25): when the booking was created, in the
 * venue's timezone whatever the browser's — "Created 9/25/2026, 3:52:49 PM by
 * Admin" for a staff booking (the creator's name, "staff" if unknown), no
 * "by" for a Mini App booking. Null when no creation time was recorded.
 */
export function issuedLine({
  createdAt,
  createdBy,
  createdByName,
}: {
  createdAt: string | null;
  createdBy: unknown;
  createdByName: string | null;
}): string | null {
  if (!createdAt) return null;
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return null;
  const created = `Created ${CREATED_AT.format(at)}`;
  return createdBy != null
    ? `${created} by ${createdByName || "staff"}`
    : created;
}

/**
 * Which footer and field state the drawer is in. An existing booking opens in
 * `view` — every field disabled until staff press Edit (2026-09-25), so a
 * stray click can't change a booking. A new booking has nothing to protect
 * and is `create` from the start.
 */
export function drawerMode(
  editBookingId: string | null | undefined,
  editing: boolean,
): "create" | "view" | "edit" {
  if (!editBookingId) return "create";
  return editing ? "edit" : "view";
}

/**
 * Whether an interaction inside the read-only Edit Booking form lands on a
 * display-only part marked `data-readonly-exempt` (e.g. the Payment records
 * fold-out), which staff may open without pressing Edit. A non-element target
 * (text node, null) is never exempt.
 */
export function isReadOnlyExempt(target: unknown): boolean {
  const closest = (target as { closest?: (selector: string) => unknown } | null)
    ?.closest;
  return typeof closest === "function"
    ? closest.call(target, "[data-readonly-exempt]") != null
    : false;
}

/** The most credit a new walk-in can spend: the smaller of the customer's
 *  balance and the booking total — the "Max" button's value. */
export function maxCreditFor(balance: number, total: number): number {
  const b = Number.isFinite(balance) ? Math.max(0, balance) : 0;
  const t = Number.isFinite(total) ? Math.max(0, total) : 0;
  return roundToCents(Math.min(b, t));
}

/**
 * The credit a new walk-in spends, from the drawer's amount field
 * (2026-09-25). At max it follows the max as the total changes; a typed
 * amount is spent exactly, or refused with the reason shown under the field
 * (the server re-judges it either way — see `resolveCreditSpend`). An invalid
 * amount spends nothing, so the summary never shows a figure Save would
 * reject.
 */
export function drawerCredit(
  credit: { atMax: boolean; input: string },
  max: number,
): { amount: number; error: string | null } {
  if (credit.atMax) return { amount: max, error: null };
  const text = credit.input.trim();
  const value = text === "" ? Number.NaN : Number(text);
  if (!Number.isFinite(value)) return { amount: 0, error: "Enter an amount." };
  if (value <= 0) return { amount: 0, error: "Must be more than $0." };
  if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
    return { amount: 0, error: "Use whole cents." };
  }
  if (Math.round(value * 100) > Math.round(max * 100)) {
    return { amount: 0, error: `More than the max ($${max.toFixed(2)}).` };
  }
  return { amount: roundToCents(value), error: null };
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
  /** `hint` replaces the tooltip, and is how a disabled option says WHY it is
   *  disabled — a greyed-out Credit button with no explanation reads as broken. */
  options: { value: T; label: string; disabled?: boolean; hint?: string }[];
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
            title={o.hint ?? o.label}
            disabled={disabled || o.disabled}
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
  const [cancelling, setCancelling] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  // Edit Booking opens read-only; this flips once staff press Edit.
  const [editing, setEditing] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Mark as Paid (2026-09-25): how a "Pay later" booking was finally paid.
  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  const [markPaidMethod, setMarkPaidMethod] =
    useState<PaymentMethodChoice>("cash");
  const [markPaidRef, setMarkPaidRef] = useState("");
  const [markingPaid, setMarkingPaid] = useState(false);
  // Promo code and credit applied at Mark as Paid.
  const [mpPromoInput, setMpPromoInput] = useState("");
  const [mpPromo, setMpPromo] = useState<{
    code: string;
    discount: number;
  } | null>(null);
  const [mpPromoError, setMpPromoError] = useState<string | null>(null);
  const [mpApplyingPromo, setMpApplyingPromo] = useState(false);
  const [mpCreditOn, setMpCreditOn] = useState(false);
  const [mpCredit, setMpCredit] = useState({ atMax: true, input: "" });
  const [promoInput, setPromoInput] = useState("");
  const [applyingPromo, setApplyingPromo] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  // Set only by a successful APPLY, and carries the `key` of the selection it
  // was quoted against. A discount is only valid for the booking it was priced
  // for, so changing the court, date, hours, tier, people or customer has to
  // drop it rather than keep showing a number the save would refuse.
  const [promo, setPromo] = useState<{
    key: string;
    code: string;
    name: string;
    discount: number;
  } | null>(null);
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
      setPromoInput("");
      setPromoError(null);
      setPromo(null);
      setConfirmingCancel(false);
      setEditing(false);
      setMarkPaidOpen(false);
      setHistoryOpen(false);
    }
  }

  // In edit mode the real starting values only arrive with the fetch, so the form
  // is seeded a second time when they land — same adjust-during-render pattern,
  // keyed on the booking so reopening the drawer re-seeds from fresh data rather
  // than from whatever the last edit left behind.
  const {
    data: editData,
    isLoading: editLoading,
    error: editError,
    mutate: retryEditBooking,
  } = useSWR<{
    booking: EditableBooking;
  }>(
    open && editBookingId ? `/api/admin/bookings/${editBookingId}` : null,
    fetcher,
    { onError: () => toast.error("Failed to load booking.") },
  );
  const editBooking = editData?.booking;
  /** A staff "Pay later" booking — paid only through Mark as Paid. */
  const isUnpaid = !!editBooking && isUnpaidBooking(editBooking);
  if (editBooking && seededBookingId !== editBooking.id) {
    setSeededBookingId(editBooking.id);
    setSelectedCustomer(editBooking.customer);
    setForm(formFromBooking(editBooking));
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
  const subTotal = sumBy(priceLines, "amount");
  const selectedCourt = find(allCourts, (c) => c.id === form.courtId);
  const summaryLines = rateSummaryLines(
    map(priceLines, "rate"),
    form.pricingMode === "per_person" ? people : 1,
  );
  /** "1h × $12.00", plus "× 4 ppl" per person — one summary row. */
  function summaryRateLabel(l: (typeof summaryLines)[number]) {
    const ppl = form.pricingMode === "per_person" ? ` × ${l.people} ppl` : "";
    return `${formatDurationMinutes(l.minutes)} × ${formatCurrency(l.hourlyRate)}${ppl}`;
  }

  /* ---- Promo, credit, and what is actually left to collect ----
   *
   * Every figure below is a PREVIEW. The server prices the booking from the
   * selection again on save, re-judges the coupon under a row lock and re-reads
   * the balance inside the booking transaction — those reads are what decide.
   * These exist so staff can read the number back to the customer first. */

  /** Identifies the selection a promo quote was priced against. A coupon can be
   *  branch-scoped and per-customer limited, and its value can be a percentage,
   *  so every input to the price belongs in here. */
  const selectionKey = [
    form.courtId,
    form.date,
    form.rateTier,
    form.pricingMode,
    form.peopleCount,
    selectedCustomer?.id ?? "",
    form.hours.join(","),
  ].join("|");
  /** A new booking is paid on arrival unless staff switch on "Pay now"
   *  (2026-10-01): it collects nothing now, and the hidden promo and credit
   *  don't touch the total — both can be applied at Mark as Paid. */
  const payLater = !editBookingId && !form.payNow;
  const appliedPromo =
    !payLater && promo && promo.key === selectionKey ? promo : null;
  // Clamped: a fixed-value coupon worth more than the booking can only ever
  // discount it to zero, never pay the customer to book.
  // An edit carries the booking's stored discount instead — same clamp as
  // `updateBooking`, so a shortened session can't be discounted below zero.
  const discount = editBookingId
    ? Math.min(Number(editBooking?.discountTotal ?? 0), subTotal)
    : appliedPromo
      ? Math.min(appliedPromo.discount, subTotal)
      : 0;
  const promoCode = editBookingId
    ? editBooking?.coupon?.redeemCode
    : appliedPromo?.code;
  const total = roundToCents(subTotal - discount);

  const isWalkInPlaceholder = selectedCustomer?.uuid === WALKIN_CUSTOMER_UUID;
  const creditBalance = Number(selectedCustomer?.creditBalance ?? 0);
  // `!editBookingId`: an edit never re-settles a booking (updateBooking leaves
  // collected money alone), so a credit booking opened for editing must not
  // show a fresh credit preview — nor have its Save blocked by a balance that
  // has since been spent on something else. It simply keeps the method it has.
  // Credit only means something on a real customer record (the seeded
  // placeholder's balance belongs to nobody) with something left to spend.
  const canUseCredit =
    !!selectedCustomer && !isWalkInPlaceholder && creditBalance > 0;
  const payingWithCredit =
    !editBookingId && !payLater && form.applyCredit && canUseCredit;
  // Credit first, then whatever is left over at the desk — at max this is the
  // same waterfall lib/core/payment-split.ts applies; a typed amount spends
  // exactly that (re-judged server-side by resolveCreditSpend).
  const maxCredit = maxCreditFor(creditBalance, total);
  const credit = drawerCredit(
    { atMax: form.creditAtMax, input: form.creditInput },
    maxCredit,
  );
  const creditApplied = payingWithCredit ? credit.amount : 0;
  const creditError = payingWithCredit ? credit.error : null;
  const dueAtCounter = roundToCents(total - creditApplied);

  /* ---- What an existing booking has already settled (edit mode only) ----
   * Shown only when the booking has a Payment or ledger row at all: a plain
   * cash/KHQR walk-in writes neither, and reading it as "$X due" would claim
   * money is owed on a booking that was paid at the desk. */
  const settledPayments = editBooking?.payments ?? [];
  const creditLogs = editBooking?.creditHistoryLogs ?? [];
  const allocations = editBooking?.paymentAllocations ?? [];
  const modifications = editBooking?.modifications ?? [];
  const hasSettlementHistory =
    !!editBookingId &&
    (settledPayments.length > 0 ||
      creditLogs.length > 0 ||
      allocations.length > 0);
  // Only a confirmed payment is money in hand — pending/failed/expired ABA
  // checkouts are listed for context but never reduce what's owed.
  // Net of the ledger: debits are negative and refunds positive, so a refunded
  // booking nets back toward zero rather than double-counting.
  const creditUsed = roundToCents(
    Math.max(-sumBy(creditLogs, (l) => Number(l.amount)), 0),
  );
  /** An edit's price before and after: how much the change in session moves
   *  the total. Positive is extra to collect, negative is owed back. Measured
   *  on the total, not the amount after credit, so a cheaper session refunds
   *  the whole drop even when part of the booking was paid with credit. */
  const originalTotal = Number(editBooking?.total ?? total);
  const priceChange = editBookingId ? roundToCents(total - originalTotal) : 0;
  /** The one number the summary ends on: the booking's total less the credit
   *  that pays for part of it — i.e. what the customer pays in money. A new
   *  booking takes off the credit being applied now. An edit keeps the amount
   *  as it was BEFORE the change, and shows the difference on its own line
   *  (`priceChange`), so staff see both what was agreed and what is new. */
  const amountToPay = !editBookingId
    ? dueAtCounter
    : roundToCents(Math.max(originalTotal - creditUsed, 0));
  /** Staff must say which drawer the remainder went into before it can be
   *  attributed to one — see the matching 422 in `createWalkInBooking`. The
   *  method group is that choice whenever credit is applied. */
  const needsRemainderMethod = payingWithCredit && dueAtCounter > 0;
  /** Nothing is collected at the desk, so there is no method to pick: either
   *  credit covers the whole total, or this is an edit of a booking that was
   *  paid with credit (an edit never re-settles, and it must keep `credits`
   *  rather than be rewritten to whatever the group would show). */
  const creditCoversAll = payingWithCredit && dueAtCounter === 0;
  /** A new booking must say how the counter part was paid, unless there is
   *  none (credit covers it) or it is paid on arrival. */
  const needsPaymentMethod = !editBookingId && !creditCoversAll && !payLater;
  const paymentMethodLocked =
    creditCoversAll ||
    payLater ||
    // A "Pay later" booking is paid through Mark as Paid, never by editing.
    isUnpaid ||
    (!!editBookingId && form.paymentMethod === WALKIN_CREDIT_METHOD_CODE);

  async function applyPromo() {
    const code = promoInput.trim();
    if (!code) return;
    setApplyingPromo(true);
    setPromoError(null);
    try {
      // The selection, never a price: the server prices the booking itself, so
      // a quote can't be talked into discounting a total the booking never had.
      const res = await fetch("/api/admin/bookings/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...bookingPayload(), redeemCode: code }),
      });
      const quote = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPromoError(quote.error ?? "That code couldn't be applied.");
        return;
      }
      if (!quote.coupon) return;
      setPromo({
        key: selectionKey,
        code: quote.coupon.redeemCode,
        name: quote.coupon.name,
        discount: quote.discount,
      });
      // Echo back the server's canonical spelling, so a code typed in lower
      // case reads the same as the one on the poster.
      setPromoInput(quote.coupon.redeemCode);
    } catch {
      setPromoError("That code couldn't be applied.");
    } finally {
      setApplyingPromo(false);
    }
  }

  function removePromo() {
    setPromo(null);
    setPromoInput("");
    setPromoError(null);
  }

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

  /** The booking selection, in the one shape both the promo quote and the save
   *  take. Shared rather than written twice so a promo can never be quoted
   *  against a different booking than the one that gets created. */
  function bookingPayload() {
    return {
      courtId: form.courtId,
      date: form.date,
      hours: form.hours,
      pricingMode: form.pricingMode,
      rateTier: form.rateTier,
      customerId: selectedCustomer?.id,
      peopleCount: form.peopleCount,
    };
  }

  /** Cancelling from here is what Live Courts lost when a booked cell started
   *  opening this drawer instead of the detail dialog. Same endpoint and same
   *  confirm step the dialog used — the capability moved, it didn't change. */
  async function handleCancel() {
    if (!editBookingId) return;
    setCancelling(true);
    const res = await fetch(`/api/admin/bookings/${editBookingId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "cancelled" }),
    });
    setCancelling(false);
    setConfirmingCancel(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to cancel booking.");
      return;
    }

    // Dropped for the same reason a save drops it: the detail dialog and a
    // second pass through this drawer both read this key, and without this
    // they would re-seed from the pre-cancel copy.
    revalidate(`/api/admin/bookings/${editBookingId}`);
    toast.success("Booking cancelled — the slot is free again.");
    onOpenChange(false);
    // `onSaved` is the board's `mutate` — the freed hour has to repaint as open
    // straight away, or staff rebook against a cell that still looks taken.
    onSaved();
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
          ...bookingPayload(),
          // An edit sends the method as shown ("" → not recorded), never a
          // remainder (it never re-settles) and never a coupon (it doesn't
          // re-run coupon rules). A new booking: see newBookingPayment.
          ...(editBookingId
            ? {
                paymentMethod: form.paymentMethod || null,
                remainderPaymentMethod: null,
                creditAmount: null,
                redeemCode: null,
                paymentReference: form.paymentReference.trim() || null,
              }
            : newBookingPayment({
                payNow: !payLater,
                paymentMethod: form.paymentMethod,
                payingWithCredit,
                needsRemainder: needsRemainderMethod,
                // Only a typed amount is sent. At max the server spends
                // whatever the balance covers when it saves, so a balance
                // that moved since the drawer loaded can't make Save fail on
                // a stale max.
                creditAmount:
                  payingWithCredit && !form.creditAtMax ? creditApplied : null,
                // The code, never the discount: the server re-judges it
                // under a row lock and computes the amount itself.
                redeemCode: appliedPromo?.code ?? null,
                paymentReference: form.paymentReference.trim() || null,
              })),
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

  // ---- Mark as Paid: promo, credit, and what is still due ----
  const markPaidTotal = Number(editBooking?.total ?? 0);
  const { dueBeforeCredit: mpDueBeforeCredit } = markPaidSummary({
    total: markPaidTotal,
    creditUsedBefore: creditUsed,
    promoDiscount: mpPromo?.discount ?? 0,
    creditNow: 0,
  });
  const mpMaxCredit = maxCreditFor(creditBalance, mpDueBeforeCredit);
  const mpCreditCalc = drawerCredit(mpCredit, mpMaxCredit);
  const mpCreditNow = mpCreditOn ? mpCreditCalc.amount : 0;
  const mpCreditError = mpCreditOn ? mpCreditCalc.error : null;
  const { dueNow: mpDueNow } = markPaidSummary({
    total: markPaidTotal,
    creditUsedBefore: creditUsed,
    promoDiscount: mpPromo?.discount ?? 0,
    creditNow: mpCreditNow,
  });
  const mpMethodChosen = includes(WALKIN_PAYMENT_METHOD_CODES, markPaidMethod);
  const canMarkPaid =
    !markingPaid && !mpCreditError && (mpDueNow === 0 || mpMethodChosen);

  function openMarkPaid() {
    setMarkPaidMethod("");
    setMarkPaidRef(editBooking?.paymentReference ?? "");
    setMpPromoInput("");
    setMpPromo(null);
    setMpPromoError(null);
    setMpCreditOn(false);
    setMpCredit({ atMax: true, input: "" });
    setMarkPaidOpen(true);
  }

  /** Quotes a promo code for this booking, as New Booking's APPLY does; the
   *  server re-judges it when marking paid. */
  async function applyMarkPaidPromo() {
    const code = mpPromoInput.trim();
    if (!code) return;
    setMpApplyingPromo(true);
    setMpPromoError(null);
    try {
      const res = await fetch("/api/admin/bookings/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...bookingPayload(), redeemCode: code }),
      });
      const quote = await res.json().catch(() => ({}));
      if (!res.ok || !quote.coupon) {
        setMpPromoError(quote.error ?? "That code couldn't be applied.");
        return;
      }
      setMpPromo({ code: quote.coupon.redeemCode, discount: quote.discount });
      setMpPromoInput(quote.coupon.redeemCode);
    } catch {
      setMpPromoError("That code couldn't be applied.");
    } finally {
      setMpApplyingPromo(false);
    }
  }

  /** Mark as Paid: confirms a "Pay later" booking — with the promo, credit
   *  and counter method chosen in the dialog. */
  async function handleMarkPaid() {
    if (!editBookingId) return;
    setMarkingPaid(true);
    const res = await fetch(`/api/admin/bookings/${editBookingId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "paid",
        paymentMethod: mpDueNow > 0 && mpMethodChosen ? markPaidMethod : null,
        paymentReference: markPaidRef.trim() || null,
        redeemCode: mpPromo?.code ?? null,
        useCredit: mpCreditOn,
        // Only a typed amount; at Max the server spends what the balance covers.
        creditAmount: mpCreditOn && !mpCredit.atMax ? mpCreditNow : null,
      }),
    });
    setMarkingPaid(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to mark as paid.");
      return;
    }
    revalidate(`/api/admin/bookings/${editBookingId}`);
    toast.success("Marked as paid.");
    setMarkPaidOpen(false);
    onOpenChange(false);
    onSaved();
  }

  const mode = drawerMode(editBookingId, editing);
  const readOnly = mode === "view";

  /** Back to read-only with the booking's saved values — the same
   *  formFromBooking the drawer seeded from, so nothing half-edited survives. */
  function discardEdits() {
    if (editBooking) {
      setForm(formFromBooking(editBooking));
      setSelectedCustomer(editBooking.customer);
    }
    setCustomerQuery("");
    setPromoInput("");
    setPromoError(null);
    setPromo(null);
    setEditing(false);
  }

  // Discard in the Edit Booking drawer asks first — it throws away every
  // change made since Edit was pressed.
  const discardGuard = useConfirmClose(discardEdits, {
    description:
      "Your changes to this booking won't be saved. It goes back to read-only.",
  });

  /* While read-only, swallow every pointer/click/key interaction inside the
   * form before it reaches a field. `<fieldset disabled>` already disables
   * native inputs and buttons, but some Base UI triggers act on
   * `pointerdown`, which browsers can still deliver to a disabled button. */
  function blockWhileReadOnly(e: SyntheticEvent) {
    if (!readOnly || isReadOnlyExempt(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  }

  const canSave =
    form.courtId &&
    form.date &&
    form.hours.length > 0 &&
    selectedCustomer &&
    !hoursLoading &&
    seeded &&
    (!needsPaymentMethod || !!form.paymentMethod) &&
    !creditError;

  return (
    <Dialog open={open} onOpenChange={closeGuard.handleOpenChange}>
      <DialogContent className="sm:max-w-[min(1248px,calc(100%-2rem))]">
        <DialogHeader className="pr-8">
          {/* The status sits next to the number because it changes what editing
              this booking MEANS — saving a cancelled one reinstates it, which is
              not something to discover after the fact. */}
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="text-[15px]">
              {editBookingId ? (
                <>
                  Edit Booking{" "}
                  {/* TextSkeleton, not Skeleton: this sits inside the title's
                      phrasing content, where a <div> would be invalid markup.
                      Dropped entirely once the load has failed — a placeholder
                      for a number that is never going to arrive just pulses
                      forever, which is the exact thing the error state exists
                      to replace. */}
                  {editBooking?.no ??
                    (editError ? null : (
                      <TextSkeleton className="h-[13px] w-16" />
                    ))}
                </>
              ) : (
                "New Booking"
              )}
            </DialogTitle>
            {editBooking ? (
              <BookingStatusBadge status={editBooking.status} />
            ) : editBookingId && !editError ? (
              // Holds the badge's place so the title row doesn't reflow around
              // it a moment later. Not shown once the load has failed — there
              // is no status coming.
              <Skeleton className="h-5 w-20 rounded-full" />
            ) : null}
            {/* Mini App changes (2026-09-29): an icon with the count, only when
                there is something to show. Outside the read-only fieldset, so
                it opens without pressing Edit. */}
            {modifications.length > 0 ? (
              // Bordered and labelled: a bare ghost icon read as decoration
              // and was easy to miss (2026-09-29).
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setHistoryOpen(true)}
                aria-label={`Change history, ${modifications.length} change${modifications.length === 1 ? "" : "s"}`}
                title="Change history"
                className="h-8 gap-1.5 border-[#E4E1DA] px-2.5 text-[12.5px] font-semibold text-[#16151F] [&_svg:not([class*='size-'])]:size-4"
              >
                <History />
                History
                <span className="rounded-full bg-[#6B4CE0] px-1.5 text-[11px] leading-[18px] text-white tabular-nums">
                  {modifications.length}
                </span>
              </Button>
            ) : null}
          </div>
          {/* When it was created and by whom (2026-09-25) — quiet metadata under
              the title. A placeholder holds the line while it loads so the
              header doesn't jump; dropped once the load has failed. */}
          {editBookingId ? (
            editBooking ? (
              issuedLine(editBooking) ? (
                <p className="text-[12px] tabular-nums text-[#6B685F]">
                  {issuedLine(editBooking)}
                </p>
              ) : null
            ) : !editError ? (
              <Skeleton className="h-3.5 w-56" />
            ) : null
          ) : null}
        </DialogHeader>
        {editBooking ? (
          <ChangeHistoryDialog
            bookingNo={editBooking.no}
            modifications={modifications}
            open={historyOpen}
            onOpenChange={setHistoryOpen}
          />
        ) : null}
        {/* Three states, and the order matters: a failed load has to win over
            "not seeded yet", or the skeleton would pulse forever on a booking
            that is never going to arrive.
            
            The skeleton is gated on `seeded` rather than on `editLoading`,
            because `seeded` is what actually means "the form is showing this
            booking's values". Between the fetch resolving and the re-seed there
            is a render where the form holds nothing but defaults, and gating on
            the fetch alone would show that empty form as if it were the
            booking. `seeded` is always true for a new booking, so none of this
            touches the create path. */}
        {editBookingId && editError ? (
          <EditLoadFailed onRetry={() => retryEditBooking()} />
        ) : editBookingId && !seeded ? (
          <WalkInDrawerSkeleton />
        ) : (
          /* 70 / 30: what is being booked on the left, how it is paid for on
           the right. A 10-column grid rather than a 7/3 fraction, so the left
           side keeps its own 3-up field grid without fighting a fractional
           parent. Stacks under lg — a counter tablet in portrait cannot carry
           two columns and still fit a full row of slot chips. */
          /* Read-only until Edit (see drawerMode): one disabled fieldset
             greys out and disables every field inside, rather than a
             `disabled` prop threaded through each one. */
          <fieldset
            disabled={readOnly}
            aria-label={readOnly ? "Booking details (read-only)" : undefined}
            onPointerDownCapture={blockWhileReadOnly}
            onMouseDownCapture={blockWhileReadOnly}
            onClickCapture={blockWhileReadOnly}
            onKeyDownCapture={blockWhileReadOnly}
            className="m-0 min-w-0 border-0 p-0"
          >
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
                                <CommandEmpty>
                                  No matching customers.
                                </CommandEmpty>
                              )}
                              {map(customers, (c) => (
                                <CommandItem
                                  key={c.id}
                                  value={c.id}
                                  data-checked={selectedCustomer?.id === c.id}
                                  onSelect={() => {
                                    setSelectedCustomer(c);
                                    // A tick given for one customer's balance
                                    // must never quietly spend another's.
                                    setForm((f) => ({
                                      ...f,
                                      applyCredit: false,
                                      creditAtMax: true,
                                      creditInput: "",
                                    }));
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

                  <div className="space-y-1.5 sm:col-span-2">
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
                      onValueChange={(v) =>
                        v && setForm({ ...form, courtId: v })
                      }
                      items={Object.fromEntries(
                        map(courtsInBranch, (c) => [c.id, c.code]),
                      )}
                    >
                      <SelectTrigger
                        // h-9 to line up with the Branch/Pricing Mode button
                        // groups on the same row (the trigger's default is h-8).
                        className="w-full data-[size=default]:h-9"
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
                      className="w-full h-9"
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
                            // `disabled:` too, not just `!fits`: in the read-only
                            // Edit Booking view the fieldset disables these, and
                            // without it they looked live beside greyed fields.
                            className={`h-8 w-16 shrink-0 whitespace-nowrap rounded-md border text-center text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                              !fits
                                ? "cursor-not-allowed border-[#E4E1DA] text-[#8A8598] opacity-50"
                                : selected
                                  ? "cursor-pointer border-[#1E3FBF] bg-[#1E3FBF] text-white"
                                  : "cursor-pointer border-[#E4E1DA] text-[#16151F] enabled:hover:bg-[#F5F6F8]"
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

                  {/* New booking (2026-10-01): what is booked and what it
                    costs, as one strip under the form — one row per rate when
                    the session crosses rates. */}
                  {!editBookingId ? (
                    <div className="sm:col-span-3">
                      {/* Rates arrive with the court snapshot; until then
                        every slot prices at $0, so hold the strip's place. */}
                      {hoursLoading && form.hours.length > 0 ? (
                        <Skeleton className="h-[58px] w-full rounded-lg" />
                      ) : summaryLines.length > 0 ? (
                        <div className="rounded-lg border border-[#E4E1DA] bg-[#F5F6F8] px-3 py-2.5 text-[12.5px]">
                          <div className="font-semibold text-[#16151F]">
                            {selectedCourt?.code} ·{" "}
                            {formatHourRanges(form.hours)}
                          </div>
                          {summaryLines.length === 1 ? (
                            <div className="mt-1 flex items-baseline justify-between gap-3">
                              <span className="text-[#6B685F]">
                                {summaryRateLabel(summaryLines[0])}
                              </span>
                              <span className="flex shrink-0 items-baseline gap-2 text-[13.5px] font-bold tabular-nums">
                                <span className="text-[12.5px] font-semibold text-[#6B685F]">
                                  Total
                                </span>
                                {formatCurrency(subTotal)}
                              </span>
                            </div>
                          ) : (
                            <div className="mt-1 space-y-0.5">
                              {map(summaryLines, (l) => (
                                <div
                                  key={l.hourlyRate}
                                  className="flex items-baseline justify-between gap-3 text-[#6B685F]"
                                >
                                  <span>{summaryRateLabel(l)}</span>
                                  <span className="shrink-0 tabular-nums">
                                    {formatCurrency(l.amount)}
                                  </span>
                                </div>
                              ))}
                              <div className="flex items-baseline justify-end gap-2 pt-0.5 text-[13.5px] font-bold tabular-nums">
                                <span className="text-[12.5px] font-semibold text-[#6B685F]">
                                  Total
                                </span>
                                {formatCurrency(subTotal)}
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="rounded-lg border border-dashed border-[#E4E1DA] px-3 py-2.5 text-[12px] text-[#8A8598]">
                          Pick a court and a time to see the total.
                        </p>
                      )}
                    </div>
                  ) : null}
                </div>
              </section>

              {/* The money column, kept whole and to one side rather than trailing
              the form: staff read the method and the total back to the customer
              together, and a reference typed in beside the amount it belongs to
              is harder to mis-file than one buried under the slot picker. */}
              <section className="min-w-0 space-y-3 lg:col-span-3 lg:border-l lg:border-[#E4E1DA] lg:pl-5">
                <div className="space-y-4">
                  {/* New booking (2026-10-01): pay on arrival is the default,
                    so the payment fields stay hidden until staff switch on
                    "Pay now". */}
                  {!editBookingId ? (
                    <>
                      <label
                        className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 ${
                          form.payNow
                            ? "border-[#1E3FBF] bg-[#EEF1FC]"
                            : "border-[#E4E1DA]"
                        }`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] font-semibold text-[#16151F]">
                            Pay now
                          </span>
                          <span className="mt-0.5 block text-[11.5px] leading-snug text-[#6B685F]">
                            {form.payNow
                              ? "Record how the customer paid."
                              : "Turn on to take payment now."}
                          </span>
                        </span>
                        <Switch
                          checked={form.payNow}
                          onCheckedChange={(checked) =>
                            setForm({ ...form, payNow: checked === true })
                          }
                        />
                      </label>
                    </>
                  ) : null}

                  {/* Promo lives above the method, because it changes the number
                  staff are about to take money for. An edit never re-runs
                  coupon rules (updateBooking leaves settled money alone), so
                  the field simply isn't offered there rather than sitting
                  inert. */}
                  {editBookingId || payLater ? null : (
                    <div className="space-y-1.5">
                      <Label htmlFor="wi-promo">Promo Code</Label>
                      {appliedPromo ? (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-[#1E3FBF] bg-[#F5F6F8] px-2.5 py-2">
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate text-[12.5px] font-semibold text-[#16151F]">
                              {appliedPromo.code}
                            </span>
                            <span className="truncate text-[11.5px] text-[#6B685F]">
                              {appliedPromo.name}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={removePromo}
                            className="shrink-0 cursor-pointer text-[11.5px] font-semibold text-[#6B685F] underline hover:text-[#16151F]"
                          >
                            Remove
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <Input
                            id="wi-promo"
                            value={promoInput}
                            onChange={(e) => {
                              setPromoInput(e.target.value);
                              setPromoError(null);
                            }}
                            placeholder="Enter a code"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            className="h-9 shrink-0"
                            // Quoting needs the booking it is quoting for: the
                            // server prices the selection rather than trusting a
                            // total, so there has to be one to price.
                            disabled={
                              applyingPromo ||
                              !promoInput.trim() ||
                              !form.courtId ||
                              form.hours.length === 0 ||
                              !selectedCustomer
                            }
                            onClick={applyPromo}
                          >
                            {applyingPromo ? "…" : "Apply"}
                          </Button>
                        </div>
                      )}
                      {promoError ? (
                        <p className="text-[11.5px] text-[#C0362C]">
                          {promoError}
                        </p>
                      ) : null}
                    </div>
                  )}

                  {/* Asked before the method, because it decides whether there
                    is a method to pick at all. Shown for any real customer so
                    staff can see the balance even when it's empty. Not on an
                    edit: that never re-settles money. */}
                  {!editBookingId &&
                  !payLater &&
                  selectedCustomer &&
                  !isWalkInPlaceholder ? (
                    <div
                      className={`space-y-2.5 rounded-lg border px-2.5 py-2 text-[12.5px] ${
                        payingWithCredit
                          ? "border-[#1E3FBF] bg-[#F5F6F8]"
                          : "border-[#E4E1DA]"
                      } ${canUseCredit ? "" : "opacity-60"}`}
                    >
                      <label
                        className={`flex items-center gap-2.5 ${
                          canUseCredit ? "cursor-pointer" : "cursor-not-allowed"
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate font-medium text-[#16151F]">
                          Credit
                        </span>
                        {/* Once credit is actually being spent, the balance reads
                          as before → after, so staff can tell the customer what
                          they'll have left. Until a court and time are picked
                          nothing is spent yet, and a "$7 → $7" would only be
                          noise — the plain balance stays. */}
                        {payingWithCredit && creditApplied > 0 ? (
                          <span className="flex shrink-0 items-baseline gap-1.5 tabular-nums">
                            <span className="text-[#8A8598] line-through">
                              {formatCurrency(creditBalance)}
                            </span>
                            <span aria-hidden className="text-[#8A8598]">
                              →
                            </span>
                            <span className="font-semibold text-[#16151F]">
                              {formatCurrency(
                                roundToCents(creditBalance - creditApplied),
                              )}
                            </span>
                            <span className="sr-only">remaining</span>
                          </span>
                        ) : (
                          <span
                            className={`shrink-0 tabular-nums ${
                              canUseCredit ? "text-[#16151F]" : "text-[#8A8598]"
                            }`}
                          >
                            {formatCurrency(creditBalance)}
                          </span>
                        )}
                        <Switch
                          checked={payingWithCredit}
                          disabled={!canUseCredit}
                          onCheckedChange={(checked) =>
                            // Switching on always starts at max — the common
                            // case is "use the credit", and staff lower it if not.
                            setForm({
                              ...form,
                              applyCredit: checked === true,
                              creditAtMax: true,
                              creditInput: "",
                            })
                          }
                        />
                      </label>

                      {/* How much, once it's on (2026-09-25). Pre-filled with
                        the max; typing takes it off max; Max puts it back. */}
                      {payingWithCredit ? (
                        <div className="space-y-1">
                          <Label htmlFor="wi-credit-amount">
                            Credit amount
                          </Label>
                          <div className="flex items-center gap-2">
                            <Input
                              id="wi-credit-amount"
                              inputMode="decimal"
                              value={
                                form.creditAtMax
                                  ? maxCredit.toFixed(2)
                                  : form.creditInput
                              }
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  creditAtMax: false,
                                  creditInput: e.target.value.replace(
                                    /[^0-9.]/g,
                                    "",
                                  ),
                                })
                              }
                              aria-invalid={creditError ? true : undefined}
                              className="bg-white tabular-nums"
                            />
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setForm({
                                  ...form,
                                  creditAtMax: true,
                                  creditInput: "",
                                })
                              }
                              disabled={form.creditAtMax}
                            >
                              Max
                            </Button>
                          </div>
                          {creditError ? (
                            <p className="text-[11.5px] text-destructive">
                              {creditError}
                            </p>
                          ) : (
                            <p className="text-[11.5px] text-[#8A8598]">
                              Max {formatCurrency(maxCredit)} ·{" "}
                              {creditBalance >= total
                                ? "the booking total"
                                : "the customer\u2019s balance"}
                            </p>
                          )}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Nothing is taken now on a pay-on-arrival booking, so there
                    is no method or receipt to record — both come with Mark as
                    Paid at check-in. */}
                  {payLater ? null : (
                    <>
                      <div className="space-y-1.5">
                        {/* Required on a new booking (2026-09-29) unless credit
                      covers it all. */}
                        <Label required={needsPaymentMethod}>
                          Payment Method
                        </Label>
                        <ButtonGroup
                          value={paymentMethodLocked ? "" : form.paymentMethod}
                          onChange={(paymentMethod) =>
                            setForm({ ...form, paymentMethod })
                          }
                          options={PAYMENT_METHOD_OPTIONS}
                          disabled={paymentMethodLocked}
                        />
                        {isUnpaid ? (
                          <p className="text-[11.5px] text-[#8A8598]">
                            Not paid yet — use Mark as Paid when the customer
                            pays.
                          </p>
                        ) : creditCoversAll ? (
                          <p className="text-[11.5px] text-[#8A8598]">
                            Paid in full by credit — nothing to collect.
                          </p>
                        ) : paymentMethodLocked ? (
                          <p className="text-[11.5px] text-[#8A8598]">
                            Paid with credit — can&rsquo;t be changed on an
                            edit.
                          </p>
                        ) : needsRemainderMethod ? (
                          <p className="text-[11.5px] text-[#8A8598]">
                            Credit doesn&rsquo;t cover it all — collect{" "}
                            {formatCurrency(dueAtCounter)} at the desk.
                          </p>
                        ) : null}
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="wi-payment-ref">Reference ID</Label>
                        <Input
                          id="wi-payment-ref"
                          value={form.paymentReference}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              paymentReference: e.target.value,
                            })
                          }
                          placeholder="From the receipt"
                          className="h-9"
                        />
                      </div>
                    </>
                  )}

                  {/* The raw rows behind the summary, folded away: the card below
                  already answers the question, these are for checking it.
                  Edit-only (`hasSettlementHistory`), and placed above the card
                  so the booking amount stays the last thing in the column.
                  Read-only — an edit leaves collected money alone. */}
                  {hasSettlementHistory ? (
                    // Exempt from the read-only guard: opening it changes
                    // nothing, so staff can check the records without Edit.
                    <details
                      data-readonly-exempt
                      className="group rounded-lg border border-[#E4E1DA] text-[12.5px]"
                    >
                      <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-[12px] font-semibold text-[#6B685F] hover:text-[#16151F] [&::-webkit-details-marker]:hidden">
                        <span>
                          Payment records (
                          {settledPayments.length +
                            allocations.length +
                            creditLogs.length}
                          )
                        </span>
                        <ChevronDown className="size-4 transition-transform duration-200 group-open:rotate-180" />
                      </summary>
                      <div className="space-y-3 border-t border-[#E4E1DA] p-3">
                        {settledPayments.length > 0 ? (
                          <div className="space-y-1">
                            <div className="text-[11.5px] font-semibold uppercase tracking-wide text-[#8A8598]">
                              Payments
                            </div>
                            {map(settledPayments, (p) => (
                              <div
                                key={p.id}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="truncate text-[#6B685F]">
                                  {p.paymentMethod.name}
                                </span>
                                <span
                                  className={`shrink-0 ${
                                    p.status === "confirmed"
                                      ? "text-[#16151F]"
                                      : "text-[#8A8598]"
                                  }`}
                                >
                                  {formatCurrency(p.amount)} ·{" "}
                                  {formatEnum(p.status)}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                        {allocations.length > 0 ? (
                          <div className="space-y-1">
                            <div className="text-[11.5px] font-semibold uppercase tracking-wide text-[#8A8598]">
                              Split
                            </div>
                            {map(allocations, (a) => (
                              <div
                                key={a.id}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="truncate text-[#6B685F]">
                                  {a.paymentMethod.name}
                                </span>
                                <span
                                  className={`shrink-0 ${
                                    a.status === "confirmed"
                                      ? "text-[#16151F]"
                                      : "text-[#8A8598]"
                                  }`}
                                >
                                  {formatCurrency(a.amount)} ·{" "}
                                  {formatEnum(a.status)}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                        {creditLogs.length > 0 ? (
                          <div className="space-y-1">
                            <div className="text-[11.5px] font-semibold uppercase tracking-wide text-[#8A8598]">
                              Credit Ledger
                            </div>
                            {map(creditLogs, (l) => (
                              <div
                                key={l.id}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="truncate text-[#6B685F]">
                                  {l.action}
                                </span>
                                <span
                                  className={`shrink-0 ${
                                    Number(l.amount) < 0
                                      ? "text-[#C0392B]"
                                      : "text-[#2E6B4F]"
                                  }`}
                                >
                                  {formatSignedCurrency(l.amount)}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </details>
                  ) : null}

                  {payLater ? null : hoursLoading && form.hours.length > 0 ? (
                    // Rates arrive with the court snapshot; until then every
                    // slot prices at $0, which read as a $0 total and a full
                    // "Refund to customer" on an edit. Hold the card's place.
                    <Skeleton className="h-[104px] w-full rounded-lg" />
                  ) : priceLines.length > 0 ? (
                    <div className="rounded-lg border border-[#E4E1DA] bg-[#F5F6F8] p-3">
                      <div className="text-[12.5px] text-[#6B685F]">
                        {formatHourRanges(form.hours)} ·{" "}
                        {formatDurationMinutes(sessionDuration)}
                        {form.pricingMode === "per_person"
                          ? ` · ${people} people`
                          : " · full court"}
                      </div>
                      {/* Subtotal only appears once something has moved it — on an
                      undiscounted cash booking the old single "Total" line is
                      still all staff read back. */}
                      {discount > 0 ? (
                        <div className="mt-2 space-y-1 border-t border-[#E4E1DA] pt-2 text-[12.5px]">
                          <div className="flex items-center justify-between text-[#6B685F]">
                            <span>Subtotal</span>
                            <span>{formatCurrency(subTotal)}</span>
                          </div>
                          <div className="flex items-center justify-between text-[#6B685F]">
                            <span className="truncate">
                              Promo code{promoCode ? ` · ${promoCode}` : ""}
                            </span>
                            <span>-{formatCurrency(discount)}</span>
                          </div>
                        </div>
                      ) : null}
                      {/* Same shape as a new booking: the (edited) price and the
                        credit taken off it. Booking Amount and Pay more below
                        then add back up to what is left of it. */}
                      {editBookingId &&
                      (creditUsed > 0 || priceChange !== 0) ? (
                        <div className="mt-2 space-y-1 border-t border-[#E4E1DA] pt-2 text-[12.5px]">
                          <div className="flex items-center justify-between text-[#6B685F]">
                            <span>Total</span>
                            <span className="tabular-nums">
                              {formatCurrency(total)}
                            </span>
                          </div>
                          {creditUsed > 0 ? (
                            <div className="flex items-center justify-between text-[#6B685F]">
                              <span>Credit applied</span>
                              <span className="tabular-nums">
                                -{formatCurrency(creditUsed)}
                              </span>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                      {payingWithCredit ? (
                        <div className="mt-2 space-y-1 border-t border-[#E4E1DA] pt-2 text-[12.5px]">
                          {/* The price before credit, so the booking amount below
                            always has something visible to be taken from. */}
                          <div className="flex items-center justify-between text-[#6B685F]">
                            <span>Total</span>
                            <span className="tabular-nums">
                              {formatCurrency(total)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-[#6B685F]">
                            <span>Credit applied</span>
                            <span className="tabular-nums">
                              -{formatCurrency(creditApplied)}
                            </span>
                          </div>
                        </div>
                      ) : null}
                      {/* Last, because it is the number staff collect: the total
                        less any credit. Everything above explains how it was
                        made up. */}
                      <div className="mt-2 flex items-center justify-between border-t border-[#E4E1DA] pt-2 text-[13.5px] font-bold">
                        <span>Booking Amount</span>
                        <span className="tabular-nums">
                          {formatCurrency(amountToPay)}
                        </span>
                      </div>
                      {/* An edit that moved the price: the original amount stays
                        above, and the difference is the one thing to act on.
                        Saving doesn't collect or refund it — it tells staff. */}
                      {priceChange > 0 ? (
                        <div className="mt-1 flex items-center justify-between text-[13.5px] font-bold text-[#C0362C]">
                          <span>Pay more</span>
                          <span className="tabular-nums">
                            {formatCurrency(priceChange)}
                          </span>
                        </div>
                      ) : priceChange < 0 ? (
                        <div className="mt-1 flex items-center justify-between text-[13.5px] font-bold text-[#1E3FBF]">
                          <span>Refund to customer</span>
                          <span className="tabular-nums">
                            {formatCurrency(-priceChange)}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  ) : !editBookingId ? null : (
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
          </fieldset>
        )}
        {/* `justify-between` only once there is something on the left to
            separate from — otherwise Save keeps its usual trailing position. */}
        <DialogFooter
          className={
            canCancelBooking(editBooking?.status)
              ? "items-center sm:justify-between"
              : undefined
          }
        >
          {canCancelBooking(editBooking?.status) ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmingCancel(true)}
              disabled={cancelling || saving}
            >
              Cancel Booking
            </Button>
          ) : null}
          {mode === "view" ? (
            <div className="flex items-center gap-2">
              <Button
                onClick={() => setEditing(true)}
                disabled={!seeded || cancelling}
                variant={isUnpaid ? "outline" : "gradient"}
              >
                Edit
              </Button>
              {isUnpaid ? (
                <Button
                  onClick={openMarkPaid}
                  disabled={!seeded || cancelling}
                  variant="gradient"
                >
                  Mark as Paid
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {mode === "edit" ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={discardGuard.ask}
                  disabled={saving || cancelling}
                >
                  Discard
                </Button>
              ) : null}
              <Button
                onClick={handleSave}
                disabled={saving || cancelling || !canSave}
                variant="gradient"
              >
                {saving ? "Saving…" : editLoading ? "Loading…" : "Save"}
              </Button>
            </div>
          )}
        </DialogFooter>

        {/* Nested inside DialogContent, not a sibling of it — a sibling would sit
            behind this drawer's own focus trap (the same rule confirm-close.tsx
            documents for the discard-changes prompt). */}
        <AlertDialog open={confirmingCancel} onOpenChange={setConfirmingCancel}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Cancel booking {editBooking?.no}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                This frees the slot for rebooking. No refund is issued
                automatically — handle any refund separately.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep Booking</AlertDialogCancel>
              <AlertDialogAction onClick={handleCancel} disabled={cancelling}>
                {cancelling ? "Cancelling…" : "Cancel Booking"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Mark as Paid (2026-09-25): confirms a "Pay later" booking when the
            customer pays — any time, before or after the session. Nested in
            DialogContent for the same focus-trap reason as the prompts above. */}
        <AlertDialog open={markPaidOpen} onOpenChange={setMarkPaidOpen}>
          {/* `nested`: raised from inside the drawer, so it draws its own
              dimmed, blurred backdrop over it (like the discard prompt). */}
          <AlertDialogContent nested>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Mark {editBooking?.no} as paid?
              </AlertDialogTitle>
              <AlertDialogDescription>
                This confirms the booking.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-3 text-[12.5px]">
              {/* Promo: one code per booking — an existing one is shown. */}
              {editBooking?.coupon ? (
                <div className="flex items-center justify-between text-[#6B685F]">
                  <span>Promo code · {editBooking.coupon.redeemCode}</span>
                  <span>applied</span>
                </div>
              ) : (
                <div className="space-y-1">
                  <Label htmlFor="wi-mp-promo">Promo code</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="wi-mp-promo"
                      value={mpPromoInput}
                      onChange={(e) => {
                        // Codes are stored upper-case (the schema upper-cases
                        // them too), so show them the way they'll match.
                        setMpPromoInput(e.target.value.toUpperCase());
                        setMpPromo(null);
                        setMpPromoError(null);
                      }}
                      placeholder="Optional"
                      autoCapitalize="characters"
                      className="uppercase"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={applyMarkPaidPromo}
                      disabled={
                        mpApplyingPromo || !mpPromoInput.trim() || !!mpPromo
                      }
                    >
                      {mpApplyingPromo ? "Applying…" : "Apply"}
                    </Button>
                  </div>
                  {mpPromoError ? (
                    <p className="text-[11.5px] text-destructive">
                      {mpPromoError}
                    </p>
                  ) : mpPromo ? (
                    <p className="text-[11.5px] text-[#8A8598]">
                      {mpPromo.code} · -{formatCurrency(mpPromo.discount)}
                    </p>
                  ) : null}
                </div>
              )}

              {/* Credit: real customers with a balance, same rules as New Booking. */}
              {selectedCustomer && !isWalkInPlaceholder && creditBalance > 0 ? (
                <div className="space-y-2 rounded-lg border border-[#E4E1DA] px-2.5 py-2">
                  <label className="flex cursor-pointer items-center gap-2.5">
                    <span className="min-w-0 flex-1 font-medium text-[#16151F]">
                      Credit
                    </span>
                    <span className="shrink-0 tabular-nums text-[#16151F]">
                      {formatCurrency(creditBalance)}
                    </span>
                    <Switch
                      checked={mpCreditOn}
                      onCheckedChange={(checked) => {
                        setMpCreditOn(checked === true);
                        setMpCredit({ atMax: true, input: "" });
                      }}
                    />
                  </label>
                  {mpCreditOn ? (
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Input
                          aria-label="Credit amount"
                          inputMode="decimal"
                          value={
                            mpCredit.atMax
                              ? mpMaxCredit.toFixed(2)
                              : mpCredit.input
                          }
                          onChange={(e) =>
                            setMpCredit({
                              atMax: false,
                              input: e.target.value.replace(/[^0-9.]/g, ""),
                            })
                          }
                          aria-invalid={mpCreditError ? true : undefined}
                          className="tabular-nums"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setMpCredit({ atMax: true, input: "" })
                          }
                          disabled={mpCredit.atMax}
                        >
                          Max
                        </Button>
                      </div>
                      {mpCreditError ? (
                        <p className="text-[11.5px] text-destructive">
                          {mpCreditError}
                        </p>
                      ) : (
                        <p className="text-[11.5px] text-[#8A8598]">
                          Max {formatCurrency(mpMaxCredit)}
                        </p>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label required={mpDueNow > 0}>Payment Method</Label>
                <ButtonGroup
                  value={markPaidMethod}
                  onChange={(method) =>
                    setMarkPaidMethod(method === markPaidMethod ? "" : method)
                  }
                  options={PAYMENT_METHOD_OPTIONS}
                  disabled={mpDueNow === 0}
                />
                {mpDueNow === 0 ? (
                  <p className="text-[11.5px] text-[#8A8598]">
                    Nothing left to collect.
                  </p>
                ) : null}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wi-markpaid-ref">Reference ID</Label>
                <Input
                  id="wi-markpaid-ref"
                  value={markPaidRef}
                  onChange={(e) => setMarkPaidRef(e.target.value)}
                  placeholder="From the receipt"
                />
              </div>

              {/* The amounts, last: what the choices above add up to. */}
              <div className="space-y-1 rounded-lg border border-[#E4E1DA] bg-[#F5F6F8] p-3">
                <div className="flex items-center justify-between text-[#6B685F]">
                  <span>Booking total</span>
                  <span className="tabular-nums">
                    {formatCurrency(markPaidTotal)}
                  </span>
                </div>
                {creditUsed > 0 ? (
                  <div className="flex items-center justify-between text-[#6B685F]">
                    <span>Paid by credit earlier</span>
                    <span className="tabular-nums">
                      -{formatCurrency(creditUsed)}
                    </span>
                  </div>
                ) : null}
                {mpPromo ? (
                  <div className="flex items-center justify-between text-[#6B685F]">
                    <span>Promo code · {mpPromo.code}</span>
                    <span className="tabular-nums">
                      -{formatCurrency(mpPromo.discount)}
                    </span>
                  </div>
                ) : null}
                {mpCreditNow > 0 ? (
                  <div className="flex items-center justify-between text-[#6B685F]">
                    <span>Paid by credit</span>
                    <span className="tabular-nums">
                      -{formatCurrency(mpCreditNow)}
                    </span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between border-t border-[#E4E1DA] pt-2 font-semibold text-[#16151F]">
                  <span>Due now</span>
                  <span className="tabular-nums">
                    {formatCurrency(mpDueNow)}
                  </span>
                </div>
              </div>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={markingPaid}>Back</AlertDialogCancel>
              <AlertDialogAction
                onClick={handleMarkPaid}
                disabled={!canMarkPaid}
              >
                {markingPaid ? "Saving…" : "Confirm & mark paid"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {closeGuard.confirmDialog}
        {discardGuard.confirmDialog}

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

/**
 * Stands in for the drawer's body while an existing booking is being fetched.
 *
 * Deliberately built on the SAME grid and section classes as the real body —
 * including the right column's divider — rather than a simpler stack of bars.
 * The point of a skeleton is that nothing moves when the content lands; a
 * placeholder that doesn't sit where the real field will is just a loading
 * animation with extra steps.
 */
function WalkInDrawerSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-10">
      <section className="min-w-0 space-y-3 lg:col-span-7">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {/* Customer — full width, and taller than the rest: it carries an
              avatar, so it is the one row whose height would visibly jump. */}
          <div className="space-y-1.5 sm:col-span-3">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-9 w-full rounded-lg" />
          </div>

          {/* Branch, Court, Pricing Mode, Date, Rate Tier — the 3-up grid.
              Segmented controls get OptionsSkeleton, which reads as "options
              still loading" rather than "no options configured". */}
          {map([0, 1, 2, 3, 4], (i) => (
            <div key={i} className="space-y-1.5">
              <Skeleton className="h-3 w-16" />
              {i === 0 || i === 2 || i === 4 ? (
                <OptionsSkeleton
                  count={i === 4 ? 3 : 2}
                  className="rounded-lg border border-[#E4E1DA] p-1.5"
                />
              ) : (
                <Skeleton className="h-9 w-full rounded-lg" />
              )}
            </div>
          ))}

          {/* Start Time — the slot chips, at the two widths the real board
              uses (w-23.5 for a merged hour, w-11 for a split half). */}
          <div className="space-y-1.5 sm:col-span-3">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-2.5 w-40" />
            <div className="flex flex-wrap gap-1.5">
              {map([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], (i) => (
                <Skeleton
                  key={i}
                  className={`h-11 ${i % 4 === 3 ? "w-11" : "w-23.5"}`}
                />
              ))}
            </div>
            <Skeleton className="h-9 w-41 rounded-lg" />
          </div>

          {/* Duration */}
          <div className="space-y-1.5 sm:col-span-3">
            <Skeleton className="h-3 w-16" />
            <div className="flex flex-wrap gap-1.5">
              {map([0, 1, 2, 3, 4], (i) => (
                <Skeleton key={i} className="h-8 w-16 rounded-md" />
              ))}
            </div>
          </div>

          {/* Internal Note */}
          <div className="space-y-1.5 sm:col-span-3">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-16 w-full rounded-lg" />
          </div>
        </div>
      </section>

      <section className="min-w-0 space-y-3 lg:col-span-3 lg:border-l lg:border-[#E4E1DA] lg:pl-5">
        <div className="space-y-4">
          {/* Payment Method */}
          <div className="space-y-1.5">
            <Skeleton className="h-3 w-28" />
            <OptionsSkeleton
              count={3}
              className="rounded-lg border border-[#E4E1DA] p-1.5"
            />
          </div>

          {/* Reference ID, plus its two-line hint */}
          <div className="space-y-1.5">
            <Skeleton className="h-3 w-36" />
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-2.5 w-full" />
            <Skeleton className="h-2.5 w-2/3" />
          </div>

          {/* The total card */}
          <div className="space-y-2 rounded-lg border border-[#E4E1DA] bg-[#F5F6F8] p-3">
            <Skeleton className="h-3 w-40" />
            <div className="flex items-center justify-between border-t border-[#E4E1DA] pt-2">
              <Skeleton className="h-4 w-12" />
              <Skeleton className="h-4 w-16" />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * Shown instead of the form when the booking couldn't be fetched.
 *
 * Without this the drawer sat on a blank form whose Save was permanently
 * disabled (it gates on `seeded`) — staff saw a booking form that looked
 * editable, accepted input and then refused to save, with one toast that had
 * already faded as the only explanation.
 */
function EditLoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
      <p className="text-[13px] font-semibold text-[#16151F]">
        Couldn&rsquo;t load this booking.
      </p>
      <p className="max-w-80 text-[12px] text-[#6B685F]">
        The booking may have been removed, or the connection dropped. Nothing
        has been changed.
      </p>
      <Button type="button" variant="outline" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}
