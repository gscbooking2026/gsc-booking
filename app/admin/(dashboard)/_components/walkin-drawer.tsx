"use client";

import { useState, type ReactNode, type SyntheticEvent } from "react";
import { filter, find, includes, map, sortBy, sumBy } from "lodash-es";
import useSWR, { useSWRConfig } from "swr";
import { toast } from "sonner";
import {
  ChevronDown,
  ChevronsUpDown,
  History,
  Plus,
  QrCode,
  Wallet,
  XIcon,
} from "lucide-react";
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
  type BookingVersionRow,
} from "./change-history-dialog";
import { fetcher } from "@/lib/fetcher";
import {
  STAFF_BOOKING_SOURCES,
  WALKIN_CREDIT_METHOD_CODE,
  WALKIN_PAY_LATER_CODE,
  WALKIN_PAYMENT_METHOD_CODES,
  WALKIN_SETTLEMENT_METHOD_CODES,
  isUnpaidBooking,
  type BookingSource,
  type WalkInPaymentMethodCode,
  type WalkInSettlementMethodCode,
} from "@/lib/core/bookings";
import { formatCurrency, formatEnum, formatSignedCurrency } from "@/lib/format";
import { roundToCents } from "@/lib/core/money";
import { bookingHoursOf } from "@/lib/core/add-on-rules";
import { creditAllOrNothing } from "@/lib/core/payment-split";
import {
  SESSION_DURATIONS_MINUTES,
  dateToHHMM,
  formatDurationMinutes,
  formatHourRanges,
  halfHoursFromStart,
} from "@/lib/time";
import { useConfirmClose } from "./confirm-close";
import { CancelBookingDialog } from "./cancel-booking-dialog";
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
import {
  AddOnPicker,
  addOnPriceLabel,
  addOnRowsFor,
  type AddOnOption,
  type AddOnPick,
} from "./add-on-picker";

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
 * A booking that has ended and given its court hours back — `failed` (an ABA
 * hold that lapsed or was abandoned) or `cancelled`. The drawer shows it
 * read-only with every section a paid booking has, its money read from the
 * saved totals (there are no slot rows left to price), and Cancel Booking and
 * Edit shown disabled (2026-10-13).
 */
export function isClosedBooking(status: string | undefined): boolean {
  return status === "failed" || status === "cancelled";
}

/** The "Payment records" fold in the Edit Booking summary column. Hidden
 *  (client, 2026-10-02); the code is kept so it can be switched back on. */
const SHOW_PAYMENT_RECORDS = false;

/** The Duration buttons shown before "More" — the lengths staff book most. */
const COMMON_SESSION_DURATIONS_MINUTES = [60, 90, 120, 180] as const;

/**
 * What a NEW booking sends for payment (2026-09-29). Payment Method is
 * required again, unless staff switch on "Book Now, Pay on Arrival": the
 * customer pays when they arrive, so the drawer sends no method ("") and
 * it goes out as the server's explicit `pay_later` — saved unpaid and settled
 * later with Mark as Paid. Credit pays the whole booking or none of it
 * (2026-10-02), so with credit there is nothing left for a method to cover.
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
 * unseen. Promo and credit can still be applied when it is paid.
 */
export function newBookingPayment({
  payNow,
  paymentMethod,
  payingWithCredit,
  needsRemainder,
  redeemCode,
  paymentReference,
}: {
  payNow: boolean;
  paymentMethod: PaymentMethodChoice;
  payingWithCredit: boolean;
  needsRemainder: boolean;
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
      redeemCode: null,
      paymentReference: null,
    };
  }
  return {
    ...createPaymentFields({ paymentMethod, payingWithCredit, needsRemainder }),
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

/**
 * The payment step of saving an unpaid booking with "Pay now" on
 * (2026-10-01): the body for the Mark as Paid endpoint
 * (`confirmPendingBooking`), sent after the edit itself is saved so it
 * charges the edited price. A method only when something is left for the
 * counter. Credit, when used, pays everything still due (all-or-nothing,
 * 2026-10-02), so no amount is sent. The server re-judges all of it.
 */
export function settleUnpaidPayload({
  paymentMethod,
  dueAtCounter,
  payingWithCredit,
  redeemCode,
  paymentReference,
}: {
  paymentMethod: PaymentMethodChoice;
  dueAtCounter: number;
  payingWithCredit: boolean;
  redeemCode: string | null;
  paymentReference: string;
}) {
  return {
    status: "paid" as const,
    paymentMethod: dueAtCounter > 0 && paymentMethod ? paymentMethod : null,
    paymentReference: paymentReference.trim() || null,
    redeemCode,
    useCredit: payingWithCredit,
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
type Court = {
  id: string;
  code: string;
  isActive: boolean;
  status: string;
  branch: { id: string; name: string };
};
type Customer = {
  id: string;
  uuid: string;
  name: string;
  telegramId: string | null;
  phone: string | null;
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
  /** null while its ABA payment is open — numbered once paid. */
  no: string | null;
  status: string;
  createdBy: string | null;
  /** When the booking was created, and the staff member's name (resolved
   *  by getBooking) — shown under the title. */
  createdAt: string | null;
  createdByName: string | null;
  pricingMode: "full_court" | "per_person";
  rateTier: RateTier;
  source: BookingSource;
  peopleCount: number;
  internalNote: string | null;
  /** What the customer typed when booking in the Mini App (2026-11-20). */
  customerNote: string | null;
  paymentMethod: { code: string } | null;
  paymentReference: string | null;
  // The discount already granted. An edit keeps it as a fixed amount rather
  // than re-running the coupon (see `updateBooking`), so the drawer has to
  // apply the same number or its total disagrees with what gets saved.
  discountTotal: string;
  // The saved subtotal — the summary's Subtotal for a closed booking, whose
  // slot rows are gone so there is nothing to re-price (see isClosedBooking).
  subTotal: string;
  // The saved total, before this edit — what "Pay more"/"Refund" is measured
  // against when staff change the session.
  total: string;
  coupon: { redeemCode: string; name: string } | null;
  customer: Customer;
  // Money already taken against this booking, read-only here — an edit never
  // re-settles (see `payingWithCredit`), so these only inform the summary.
  payments: {
    id: string;
    paymentMethod: { name: string };
    amount: string;
    // This booking's share of the payment — less than `amount` when one
    // KHQR payment paid for several courts (2026-12-04).
    allocateAmount: string;
    status: string;
  }[];
  creditHistoryLogs: { id: string; action: string; amount: string }[];
  /** The booking's versions, oldest first (getBooking) — more than one only
   *  when it was changed in the Mini App. */
  versions: BookingVersionRow[];
  court: { id: string; branch: { id: string } };
  bookingSlots: { slotDate: string; hour: string }[];
  /** Add-on lines as booked (2026-11-18) — seeded into the picker so a save
   *  keeps them, at their booked price. */
  bookingAddOns?: {
    addOnId: string;
    name: string;
    price: string;
    quantity: number;
    couponApplicable: boolean;
    priceUnit: "booking" | "hour";
  }[];
};
type RateTier = "weekday" | "weekend" | "holiday";
/** "" is "not recorded" — only reachable in edit mode, for a booking made
 *  before staff were asked how it was paid. Mini App bookings record `khqr`
 *  or `credits` from the payment waterfall (see createCustomerBooking). */
type PaymentMethodChoice = WalkInSettlementMethodCode | "";

const SOURCE_LABELS: Record<BookingSource, string> = {
  mini_app: "Mini App",
  walk_in: "Walk-in",
  phone_call: "Phone call",
};

/** The two sources staff can pick (2026-10-05). A Mini App booking shows its
 *  own source instead, read-only — see the Source field. */
const STAFF_SOURCE_OPTIONS = [...STAFF_BOOKING_SOURCES].map((code) => ({
  value: code as BookingSource,
  label: SOURCE_LABELS[code],
}));

const PAYMENT_METHOD_LABELS: Record<WalkInPaymentMethodCode, string> = {
  cash: "Cash",
  khqr: "KHQR",
};

/** Only the money-at-the-desk methods. Credit isn't one of the choices: it is
 *  the "Pay With" Credit option, and this group shows only when
 *  Cash / KHQR is picked. Built from the core list so the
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
    // unpaid, paid later from Edit Booking. "Pay now" reveals the payment
    // fields.
    payNow: false,
    // Off until staff tick it, so a customer's balance is only ever spent on
    // purpose. When on, credit pays the whole amount due.
    applyCredit: false,
    paymentReference: "",
    internalNote: "",
    // Walk-in by default (2026-10-05); staff switch to Phone call.
    source: "walk_in" as BookingSource,
    // Add-ons picked (2026-11-18) — ids and quantities only.
    addOns: [] as AddOnPick[],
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
    // An unpaid booking has no method yet; this is the one "Pay now" takes,
    // Cash by default as on New Booking (2026-10-01).
    paymentMethod:
      booking.status === "unpaid"
        ? "cash"
        : includes(WALKIN_SETTLEMENT_METHOD_CODES, booking.paymentMethod?.code)
          ? (booking.paymentMethod!.code as WalkInSettlementMethodCode)
          : "",
    // Pay With opens on how a paid booking was paid (2026-10-06): Credit for
    // one paid with credit. An edit still never re-settles — with no extra
    // to pay, saving on Credit charges nothing (see `creditInvalid`). A closed
    // booking shows how it was paid the same way (2026-10-13).
    applyCredit:
      (booking.status === "paid" || isClosedBooking(booking.status)) &&
      booking.paymentMethod?.code === WALKIN_CREDIT_METHOD_CODE,
    payNow: false,
    paymentReference: booking.paymentReference ?? "",
    internalNote: booking.internalNote ?? "",
    source: booking.source ?? "walk_in",
    addOns: map(booking.bookingAddOns ?? [], (l) => ({
      addOnId: l.addOnId,
      quantity: l.quantity,
    })),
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

/**
 * Whether a walk-in may pay with credit (2026-10-02): only when the balance
 * covers everything still due — credit pays the whole booking or none of it,
 * the same `creditAllOrNothing` rule the server applies. Nothing due yet (no
 * court picked) doesn't block the switch.
 */
export function creditCoversDue(balance: number, due: number): boolean {
  return balance > 0 && creditAllOrNothing(due, balance).bankDue === 0;
}

/**
 * Whether editing an already-paid booking marks Payment Method as required:
 * yes when it was paid with a method the counter can pick (Cash, ABA…), so
 * staff see it is part of the record they are saving. No for credit — that
 * field is locked on an edit — or when no counter method was recorded.
 */
export function paidEditNeedsMethod(
  status: string | undefined,
  recordedMethod: string | null | undefined,
): boolean {
  return (
    status !== "unpaid" &&
    recordedMethod !== WALKIN_CREDIT_METHOD_CODE &&
    includes(WALKIN_SETTLEMENT_METHOD_CODES, recordedMethod)
  );
}

/**
 * The SWR keys a walk-in save or cancel makes stale (2026-10-03): the Live
 * Courts board, every Bookings list (the Bookings page, Live Courts' New and
 * Upcoming feed) and every booking's detail. Matched by prefix so any date,
 * branch or filter variant open anywhere is refreshed, not just the list of
 * the page that opened the drawer.
 */
export function isBookingDataKey(key: unknown): boolean {
  return (
    typeof key === "string" &&
    (key.startsWith("/api/admin/live-courts") ||
      key.startsWith("/api/admin/bookings"))
  );
}

/** Segmented control for the short, always-visible choices (branch, pricing mode,
 * rate tier) — one tap instead of open-then-pick, and every option stays readable
 * at a glance. Longer lists (courts, customers) still belong in a Select. */
function ButtonGroup<T extends string>({
  value,
  onChange,
  options,
  disabled,
  bare,
}: {
  value: T;
  onChange: (value: T) => void;
  /** `hint` replaces the tooltip, and is how a disabled option says WHY it is
   *  disabled — a greyed-out Credit button with no explanation reads as broken.
   *  `icon` sits before the label. */
  options: {
    value: T;
    label: string;
    icon?: ReactNode;
    disabled?: boolean;
    hint?: string;
  }[];
  disabled?: boolean;
  /** No border of its own — for a group set inside a card that has one. */
  bare?: boolean;
}) {
  return (
    <div
      className={`flex gap-0.5 p-0.5 ${bare ? "" : "rounded-lg border border-[#E4E1DA]"}`}
    >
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
            className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              selected
                ? "bg-[#1E3FBF] font-semibold text-white"
                : "cursor-pointer text-[#6B685F] hover:bg-[#F5F6F8]"
            }`}
          >
            {o.icon}
            <span className="truncate">{o.label}</span>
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
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  // New or unpaid booking without "Pay now" (2026-10-01): Save asks first,
  // so a booking isn't left unpaid by forgetting to switch on "Pay now".
  const [confirmingPayLater, setConfirmingPayLater] = useState(false);
  // Set when Save is pressed with Credit ticked but a balance that can't pay
  // (2026-10-02): the checkbox is never disabled, so Save is where it's caught.
  const [creditError, setCreditError] = useState(false);
  // Edit Booking opens read-only; this flips once staff press Edit.
  const [editing, setEditing] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [allDurationsOpen, setAllDurationsOpen] = useState(false);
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
  // Staff pressed Remove on the code a paid booking already has (2026-10-03):
  // its discount comes off, and the field opens for another code.
  const [couponRemoved, setCouponRemoved] = useState(false);
  const { mutate: revalidate } = useSWRConfig();
  /** Refetches Live Courts and Bookings after a save, payment or cancel —
   *  including this booking's own detail, which the detail dialog and a second
   *  pass through this drawer read and would otherwise re-seed from stale. */
  function refreshBookingData() {
    revalidate(isBookingDataKey);
  }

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
      setCouponRemoved(false);
      setConfirmingCancel(false);
      setConfirmingPayLater(false);
      setCreditError(false);
      setEditing(false);
      setHistoryOpen(false);
      setAllDurationsOpen(false);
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
  /** A staff "Pay later" booking — paid from this drawer with "Pay now". */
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

  /** Search found nobody (or the wrong person): open New Customer with what
   *  was typed — digits go to Phone, words to Name. */
  function openNewCustomerFromSearch() {
    const q = customerQuery.trim();
    const looksLikePhone = /^[\d\s+()-]+$/.test(q);
    setNewCustomer({
      ...EMPTY_CUSTOMER_FORM,
      name: looksLikePhone ? "" : q,
      phone: looksLikePhone ? q : "",
    });
    setCustomerPickerOpen(false);
    setNewCustomerOpen(true);
  }

  /** Picks a customer from anywhere in the customer field. A tick given for one
   *  customer's balance must never quietly spend another's. */
  function pickCustomer(c: Customer) {
    setSelectedCustomer(c);
    setForm((f) => ({ ...f, applyCredit: false }));
  }

  // Only courts that can take a booking — the save refuses an unlisted or
  // under-maintenance one. The court a booking being edited already sits on
  // stays, so the picker still names it.
  const courtsInBranch = form.branchId
    ? filter(
        allCourts,
        (c) =>
          c.branch.id === form.branchId &&
          ((c.isActive && c.status === "active") ||
            c.id === editBooking?.court.id),
      )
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
  /** The court's own amount — the strip's "Amount" when there are no add-ons. */
  const courtAmount = sumBy(priceLines, "amount");

  // Add-ons (2026-11-18): what the branch offers, and what this booking
  // already has at its booked price (an edit keeps those as booked).
  const { data: addOnData } = useSWR<{ addOns: AddOnOption[] }>(
    open && form.branchId
      ? `/api/admin/bookings/add-ons?branchId=${form.branchId}`
      : null,
    fetcher,
  );
  const addOnOptions = addOnData?.addOns ?? [];
  const bookedAddOns: AddOnOption[] = map(
    editBooking?.bookingAddOns ?? [],
    (l) => ({
      id: l.addOnId,
      name: l.name,
      price: Number(l.price),
      couponApplicable: l.couponApplicable,
      priceUnit: l.priceUnit,
    }),
  );
  // Per-hour add-ons follow the picked duration (each slot is 30 minutes).
  const addOnRows = addOnRowsFor(
    form.addOns,
    addOnOptions,
    bookedAddOns,
    bookingHoursOf(form.hours.length),
  );
  const addOnsTotal = sumBy(addOnRows, "amount");
  /** Court + every add-on — the booking's subtotal, as the server prices it. */
  const subTotal = roundToCents(courtAmount + addOnsTotal);
  /** What a promo may discount: court + the coupon-applicable add-ons only. */
  const couponBase = roundToCents(
    courtAmount +
      sumBy(
        filter(addOnRows, (r) => r.couponApplicable),
        "amount",
      ),
  );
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
    // A coupon can reach add-ons, so changing them re-quotes it.
    map(form.addOns, (a) => `${a.addOnId}x${a.quantity}`).join(","),
  ].join("|");
  /** Whether this drawer can take payment: a new booking, or an unpaid one
   *  (2026-10-01 — settled here with "Pay now" + Save, replacing Mark as
   *  Paid). A paid booking's money is settled and an edit never re-takes it. */
  const canSettle = !editBookingId || isUnpaid;
  /** Pay on arrival unless staff switch on "Pay now": nothing is collected,
   *  and the hidden promo and credit don't touch the total. */
  const payLater = canSettle && !form.payNow;
  /** Editing a paid booking (2026-10-03): it can take a promo code it doesn't
   *  have yet, and Credit can pay a "Pay more" extra. */
  const isPaidEdit = editBooking?.status === "paid";
  /** Failed or cancelled: read-only, every section shown (see isClosedBooking). */
  const isClosed = isClosedBooking(editBooking?.status);
  /** The code a paid (or closed) booking already has, while staff haven't
   *  removed it. */
  const keptCoupon =
    (isPaidEdit || isClosed) && !couponRemoved
      ? (editBooking?.coupon ?? null)
      : null;
  /** Where the Promo Code section shows: taking payment while the booking has
   *  no code, or any paid booking's edit — admin can add, replace or remove
   *  its code there (2026-10-03). One code per booking either way. */
  const showPromo =
    (canSettle && !payLater && !editBooking?.coupon) || isPaidEdit || isClosed;
  const appliedPromo =
    showPromo && promo && promo.key === selectionKey ? promo : null;
  // Clamped: a fixed-value coupon worth more than the booking can only ever
  // discount it to zero, never pay the customer to book.
  // An edit carries the booking's stored discount — same clamp as
  // `updateBooking`, so a shortened session can't be discounted below zero —
  // plus, when settling an unpaid booking, a code applied now.
  // A paid booking whose code staff removed carries no stored discount.
  const storedDiscount =
    editBookingId && !(isPaidEdit && couponRemoved)
      ? Number(editBooking?.discountTotal ?? 0)
      : 0;
  // Capped at the coupon base, not the subtotal: add-ons a coupon can't
  // discount are always charged in full (2026-11-18).
  const discount = Math.min(
    storedDiscount + (appliedPromo?.discount ?? 0),
    couponBase,
  );
  const promoCode = isPaidEdit
    ? (keptCoupon?.redeemCode ?? appliedPromo?.code)
    : (editBooking?.coupon?.redeemCode ?? appliedPromo?.code);
  const total = roundToCents(subTotal - discount);

  /* ---- What an existing booking has already settled (edit mode only) ----
   * Shown only when the booking has a Payment or ledger row at all: a plain
   * cash/KHQR walk-in writes neither, and reading it as "$X due" would claim
   * money is owed on a booking that was paid at the desk. */
  const settledPayments = editBooking?.payments ?? [];
  const creditLogs = editBooking?.creditHistoryLogs ?? [];
  const hasSettlementHistory =
    !!editBookingId && (settledPayments.length > 0 || creditLogs.length > 0);
  // Only a confirmed payment is money in hand — pending/failed/expired ABA
  // checkouts are listed for context but never reduce what's owed.
  // Net of the ledger: debits are negative and refunds positive, so a refunded
  // booking nets back toward zero rather than double-counting.
  const creditUsed = roundToCents(
    Math.max(-sumBy(creditLogs, (l) => Number(l.amount)), 0),
  );

  const isWalkInPlaceholder = selectedCustomer?.uuid === WALKIN_CUSTOMER_UUID;
  const creditBalance = Number(selectedCustomer?.creditBalance ?? 0);
  /** What is left to pay before any credit spent now: the total, less credit
   *  an unpaid booking already spent when it was made — the same figure
   *  `confirmPendingBooking` charges. */
  const dueBeforeCredit = roundToCents(
    Math.max(total - (isUnpaid ? creditUsed : 0), 0),
  );
  // Credit only means something on a real customer record (the seeded
  // placeholder's balance belongs to nobody), and only when it covers the
  // whole amount due — all-or-nothing, 2026-10-02.
  const hasCredit =
    !!selectedCustomer && !isWalkInPlaceholder && creditBalance > 0;
  const canUseCredit =
    hasCredit && creditCoversDue(creditBalance, dueBeforeCredit);
  /** The balance the Credit row shows — $0.00 for the General customer or
   *  before one is picked, since the row is always there (2026-10-02). */
  const shownCreditBalance = hasCredit ? creditBalance : 0;
  // Only when taking payment: a paid booking opened for editing must not show
  // a fresh credit preview — nor have its Save blocked by a balance that has
  // since been spent on something else. Turns itself off if the total grows
  // past the balance after staff switched it on.
  const payingWithCredit =
    canSettle && !payLater && form.applyCredit && canUseCredit;
  /** What the Credit checkbox shows. It is never disabled (2026-10-02), so it
   *  can be ticked with a balance that can't pay — Save then refuses
   *  (`creditInvalid`) rather than quietly saving without credit. */
  const settleCreditTicked = canSettle && !payLater && form.applyCredit;
  const settleCreditInvalid = settleCreditTicked && !canUseCredit;
  // Credit pays everything due, or nothing.
  const creditApplied = payingWithCredit ? dueBeforeCredit : 0;
  const dueAtCounter = roundToCents(dueBeforeCredit - creditApplied);

  /** A paid booking's price before and after: how much the change in session
   *  moves the total. Positive is extra to collect, negative is owed back.
   *  Measured on the total, not the amount after credit, so a cheaper session
   *  refunds the whole drop even when part of the booking was paid with
   *  credit. Nothing for an unpaid booking — nothing has been paid yet. */
  const originalTotal = Number(editBooking?.total ?? total);
  // A closed booking has no slots to re-price, so its $0 preview total must not
  // read as a full "Refund to customer".
  const priceChange =
    editBookingId && !isUnpaid && !isClosed
      ? roundToCents(total - originalTotal)
      : 0;

  /** Editing a paid booking (2026-10-03): the Credit card shows here too, and
   *  ticking it pays the "Pay more" amount from the wallet — all of it or
   *  none, the create rule. The server re-prices the extra itself. */
  const extraDue = isPaidEdit ? Math.max(priceChange, 0) : 0;
  const extraCreditTicked = isPaidEdit && form.applyCredit;
  const payingExtraWithCredit =
    extraCreditTicked &&
    hasCredit &&
    extraDue > 0 &&
    creditCoversDue(creditBalance, extraDue);
  /** Where the Credit card shows: taking payment, editing a paid booking, or
   *  viewing a closed one. */
  const showCredit = (canSettle && !payLater) || isPaidEdit || isClosed;
  /** What the Credit checkbox shows, on create and edit alike. Never
   *  disabled, so a balance that can't pay is caught on Save
   *  (`creditInvalid`) rather than quietly saving without credit. A closed
   *  booking shows how it was paid (seeded by formFromBooking). */
  const creditTicked =
    settleCreditTicked || extraCreditTicked || (isClosed && form.applyCredit);
  /** Credit is how this paid booking was already paid — so Credit with no
   *  extra is just showing that, not a payment to refuse. */
  const paidWithCreditBefore =
    isPaidEdit &&
    editBooking?.paymentMethod?.code === WALKIN_CREDIT_METHOD_CODE;
  const creditInvalid =
    settleCreditInvalid ||
    (extraCreditTicked &&
      (extraDue > 0 ? !payingExtraWithCredit : !paidWithCreditBefore));
  const creditErrorMessage =
    extraCreditTicked && extraDue === 0
      ? "No extra to pay"
      : "No credit balance";
  /** The one number the summary ends on — "Total Booking" (2026-10-02): the
   *  booking's price after promo, NOT less credit, so a booking paid with
   *  credit reads $13.00 rather than $0.00. When taking payment it is the
   *  current total. A paid booking keeps the total as it was BEFORE the
   *  change, and shows the difference on its own line (`priceChange`), so
   *  staff see both what was agreed and what is new. */
  const totalBooking = canSettle ? total : originalTotal;
  /** Subtotal and promo the summary card shows. A closed booking's slot rows
   *  are gone, so both come from what was saved on it rather than a re-price. */
  const summarySubTotal = isClosed
    ? Number(editBooking?.subTotal ?? 0)
    : subTotal;
  const summaryDiscount = isClosed
    ? Number(editBooking?.discountTotal ?? 0)
    : discount;
  /** Staff must say which drawer the remainder went into before it can be
   *  attributed to one — see the matching 422 in `createWalkInBooking`. The
   *  method group is that choice whenever credit is applied. */
  const needsRemainderMethod = payingWithCredit && dueAtCounter > 0;
  /** Nothing is collected at the desk, so there is no method to pick. */
  const creditCoversAll = payingWithCredit && dueAtCounter === 0;
  /** Taking payment must say how the counter part was paid, unless there is
   *  none (credit covers it) or it is paid on arrival. */
  const needsPaymentMethod = canSettle && !creditCoversAll && !payLater;
  /** Save stays enabled while Credit is ticked, so pressing it can say what's
   *  wrong with the credit instead of waiting on a method staff won't pick. */
  const methodBlocksSave = needsPaymentMethod && !creditTicked;
  /** The asterisk on Payment Method: required when taking payment, and on
   *  an edit of a booking that was paid with a counter method — but never
   *  while Credit is picked (2026-10-05), which greys the group out. */
  const paymentMethodRequired =
    !creditTicked &&
    (needsPaymentMethod ||
      (!!editBooking &&
        paidEditNeedsMethod(
          editBooking.status,
          editBooking.paymentMethod?.code,
        )));
  /** A paid booking that was paid with credit keeps `credits` — an edit
   *  never re-settles, so its method can't be changed. */
  const paidWithCreditLocked =
    !!editBookingId &&
    !isUnpaid &&
    form.paymentMethod === WALKIN_CREDIT_METHOD_CODE;
  /** Disabled whenever Credit is picked (2026-10-05), even before a Save
   *  finds the balance short — Cash / KHQR is the other option. */
  const paymentMethodLocked = creditTicked || payLater || paidWithCreditLocked;

  async function applyPromo() {
    const code = promoInput.trim();
    if (!code) return;
    // The code this booking already had: put it back as it was rather than
    // quote it, since its own use would count against its limits.
    if (
      isPaidEdit &&
      couponRemoved &&
      editBooking?.coupon?.redeemCode.toUpperCase() === code.toUpperCase()
    ) {
      setCouponRemoved(false);
      setPromoInput("");
      setPromoError(null);
      return;
    }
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
  // Duration buttons (2026-10-21): the common lengths up front, "More" for the
  // full 1h–8h list. Opened on its own when the session is already a length
  // the short list lacks (editing a 4h booking), so the pick stays visible.
  const durationsExpanded =
    allDurationsOpen ||
    (sessionDuration > 0 &&
      !(COMMON_SESSION_DURATIONS_MINUTES as readonly number[]).includes(
        sessionDuration,
      ));
  const durationOptions = durationsExpanded
    ? SESSION_DURATIONS_MINUTES
    : COMMON_SESSION_DURATIONS_MINUTES;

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
    pickCustomer(customer);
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
      // Only the picks that resolved to a row — the server re-prices them.
      addOns: map(addOnRows, (r) => ({ addOnId: r.id, quantity: r.quantity })),
    };
  }

  /** Cancelling from here is what Live Courts lost when a booked cell started
   *  opening this drawer instead of the detail dialog. The confirm (and its
   *  refund choice) is the shared CancelBookingDialog; this is what follows. */
  function handleCancelled() {
    // Dropped for the same reason a save drops it: the detail dialog and a
    // second pass through this drawer both read this key, and without this
    // they would re-seed from the pre-cancel copy.
    refreshBookingData();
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
          // An edit never re-settles the original payment: no remainder, and
          // no coupon except one newly applied to a paid booking (2026-10-03),
          // sent as its code — the server re-judges it and prices the
          // discount itself. A paid booking sends the method
          // as shown ("" → not recorded); an unpaid one keeps what it has —
          // payment, if any, is the separate step below. A new booking: see
          // newBookingPayment.
          ...(editBookingId
            ? {
                paymentMethod: isUnpaid
                  ? (editBooking?.paymentMethod?.code ?? null)
                  : form.paymentMethod || null,
                remainderPaymentMethod: null,
                creditAmount: null,
                redeemCode: isPaidEdit ? (appliedPromo?.code ?? null) : null,
                // Removing (or replacing) the code it had.
                ...(isPaidEdit && couponRemoved && editBooking?.coupon
                  ? { clearCoupon: true }
                  : {}),
                paymentReference: isUnpaid
                  ? (editBooking?.paymentReference ?? null)
                  : form.paymentReference.trim() || null,
                // A flag, never an amount: the server prices the extra.
                ...(payingExtraWithCredit ? { payExtraWithCredit: true } : {}),
              }
            : newBookingPayment({
                payNow: !payLater,
                paymentMethod: form.paymentMethod,
                payingWithCredit,
                needsRemainder: needsRemainderMethod,
                // The code, never the discount: the server re-judges it
                // under a row lock and computes the amount itself.
                redeemCode: appliedPromo?.code ?? null,
                paymentReference: form.paymentReference.trim() || null,
              })),
          internalNote: form.internalNote || null,
          // A Mini App booking's source isn't the drawer's to change.
          ...(form.source === "mini_app" ? {} : { source: form.source }),
        }),
      },
    );

    if (!res.ok) {
      setSaving(false);
      const body = await res.json().catch(() => ({}));
      toast.error(
        body.error ??
          (editBookingId
            ? "Failed to update booking."
            : "Failed to create booking."),
      );
      return;
    }

    // Unpaid + "Pay now" (2026-10-01, replaces Mark as Paid): take the
    // payment once the edit is saved, so it charges the edited price. If it
    // fails the edit stays saved and the booking stays unpaid — the drawer
    // stays open for staff to fix it and Save again.
    if (editBookingId && isUnpaid && !payLater) {
      const paid = await fetch(`/api/admin/bookings/${editBookingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          settleUnpaidPayload({
            paymentMethod: form.paymentMethod,
            dueAtCounter,
            payingWithCredit,
            redeemCode: appliedPromo?.code ?? null,
            paymentReference: form.paymentReference,
          }),
        ),
      });
      if (!paid.ok) {
        setSaving(false);
        refreshBookingData();
        onSaved();
        const body = await paid.json().catch(() => ({}));
        toast.error(
          `Changes saved, but payment failed: ${body.error ?? "please try again."}`,
        );
        return;
      }
    }
    setSaving(false);

    refreshBookingData();
    toast.success(
      !editBookingId
        ? "Booking created."
        : isUnpaid && !payLater
          ? "Booking paid."
          : "Booking updated.",
    );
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
    setCouponRemoved(false);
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
    (!methodBlocksSave || !!form.paymentMethod);

  function submit() {
    if (creditInvalid) {
      setCreditError(true);
      toast.error(creditErrorMessage);
      return;
    }
    // New or unpaid booking saved without "Pay now" (an unpaid edit since
    // 2026-10-01): ask first.
    if (payLater) setConfirmingPayLater(true);
    else handleSave();
  }

  /** The rate row(s) and Total under "Court · time" — in the summary strip
   *  and the pay-on-arrival popup alike. With add-ons (2026-11-18): every
   *  line priced on the right, one row per add-on, then Amount = court +
   *  add-ons. */
  const rateRows =
    addOnRows.length > 0 ? (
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
        {map(addOnRows, (r) => (
          <div
            key={r.id}
            className="flex items-baseline justify-between gap-3 text-[#6B685F]"
          >
            <span className="min-w-0 truncate">
              {r.name} ×{r.quantity}
              {r.hours !== null
                ? ` · ${r.hours}h × ${addOnPriceLabel(r)}`
                : null}
            </span>
            <span className="shrink-0 tabular-nums">
              {formatCurrency(r.amount)}
            </span>
          </div>
        ))}
        <div className="flex items-baseline justify-end gap-2 pt-0.5 text-[13.5px] font-bold tabular-nums">
          <span className="text-[12.5px] font-semibold text-[#6B685F]">
            Amount
          </span>
          {formatCurrency(subTotal)}
        </div>
      </div>
    ) : summaryLines.length === 1 ? (
      <div className="mt-1 flex items-baseline justify-between gap-3">
        <span className="text-[#6B685F]">
          {summaryRateLabel(summaryLines[0])}
        </span>
        <span className="flex shrink-0 items-baseline gap-2 text-[13.5px] font-bold tabular-nums">
          <span className="text-[12.5px] font-semibold text-[#6B685F]">
            Amount
          </span>
          {formatCurrency(courtAmount)}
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
            Amount
          </span>
          {formatCurrency(courtAmount)}
        </div>
      </div>
    );

  return (
    <Dialog open={open} onOpenChange={closeGuard.handleOpenChange}>
      {/* Never taller than the window: on a short screen the form scrolls
          between the title and the buttons, which both stay in view. */}
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-[min(1248px,calc(100%-2rem))]">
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
                  {editBooking
                    ? (editBooking.no ?? "—")
                    : editError ? null : (
                      <TextSkeleton className="h-[13px] w-16" />
                    )}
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
            {/* A booking changed in the Mini App (v2, 2026-11-16): History
                with the number of changes, by the title as the old Modify
                had it. Outside the read-only fieldset, so it opens without
                pressing Edit. Bordered and labelled, not a bare icon. */}
            {editBooking && editBooking.versions.length > 1 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setHistoryOpen(true)}
                aria-label={`Change history, ${editBooking.versions.length - 1} change${editBooking.versions.length === 2 ? "" : "s"}`}
                title="Change history"
                className="h-8 gap-1.5 border-[#E4E1DA] px-2.5 text-[12.5px] font-semibold text-[#16151F] [&_svg:not([class*='size-'])]:size-4"
              >
                <History />
                History
                <span className="rounded-full bg-[#6B4CE0] px-1.5 text-[11px] leading-[18px] text-white tabular-nums">
                  {editBooking.versions.length - 1}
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
            bookingNo={editBooking.no ?? "—"}
            versions={editBooking.versions}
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
        {/* The side padding leaves room for the fields' focus rings. */}
        <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4 py-0.5">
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
                  <div className="space-y-1.5 sm:col-span-2">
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
                              placeholder="Search by name or phone…"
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
                                    pickCustomer(c);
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
                                      {c.phone ??
                                        (c.telegramId
                                          ? `@${c.telegramId}`
                                          : "No contact")}{" "}
                                      · {formatCurrency(c.creditBalance)} credit
                                    </span>
                                  </span>
                                </CommandItem>
                              ))}
                              {/* Nobody found, or the wrong person:
                                  open New Customer with what was typed
                                  (2026-10-07). */}
                              {customerQuery.trim() && !customersLoading && (
                                <CommandItem
                                  value="__new_customer__"
                                  onSelect={openNewCustomerFromSearch}
                                >
                                  <Plus className="h-4 w-4" />
                                  <span className="truncate text-[13px] font-medium">
                                    New customer “{customerQuery.trim()}”
                                  </span>
                                </CommandItem>
                              )}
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

                  {/* Where the booking came from (2026-10-05), stored on the
                  booking. A Mini App booking shows "Mini App", read-only.
                  Sits right of Customer (swapped 2026-11-18). */}
                  <div className="space-y-1.5">
                    <Label required>Source</Label>
                    {form.source === "mini_app" ? (
                      <ButtonGroup
                        value={form.source}
                        onChange={() => {}}
                        options={[
                          { value: "mini_app", label: SOURCE_LABELS.mini_app },
                        ]}
                        disabled
                      />
                    ) : (
                      <ButtonGroup
                        value={form.source}
                        onChange={(source) => setForm({ ...form, source })}
                        options={STAFF_SOURCE_OPTIONS}
                      />
                    )}
                  </div>

                  <div className="space-y-1.5 sm:col-span-2">
                    <Label required>Branch</Label>
                    {branchesLoading ? (
                      <OptionsSkeleton className="rounded-lg border border-[#E4E1DA] p-1.5" />
                    ) : (
                      <ButtonGroup
                        value={form.branchId}
                        onChange={(branchId) =>
                          // Add-ons are per branch, so a new branch starts with none.
                          setForm({ ...form, branchId, courtId: "", addOns: [] })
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
                        // Holiday tier hidden for now (2026-10-22).
                        // { value: "holiday" as const, label: "Holiday" },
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

                  {/* Add-on services (2026-11-18): under Pricing Mode, as wide
                    as Branch. Hidden when the branch offers none — unless the
                    booking already has some. */}
                  {addOnOptions.length > 0 || addOnRows.length > 0 ? (
                    <div className="sm:col-span-2 sm:col-start-1">
                      <AddOnPicker
                        options={addOnOptions}
                        rows={addOnRows}
                        onChange={(addOns) => setForm({ ...form, addOns })}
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
                      {map(durationOptions, (duration) => {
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
                      {!durationsExpanded ? (
                        <button
                          type="button"
                          onClick={() => setAllDurationsOpen(true)}
                          aria-label="Show all durations, up to 8 hours"
                          className="flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-dashed border-[#E4E1DA] px-2.5 text-[12px] font-semibold text-[#1E3FBF] enabled:hover:bg-[#F5F6F8] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          More
                          <ChevronDown className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* Customer Note | Internal Note side by side (2026-11-21).
                    The customer's own note from the Mini App is read-only and
                    shown only when there is one; without it, Internal Note
                    takes the full row. */}
                  <div className="grid grid-cols-1 gap-4 sm:col-span-3 sm:grid-cols-2">
                    {editBooking?.customerNote ? (
                      <div className="flex flex-col gap-1.5">
                        <Label>Customer Note</Label>
                        <p className="min-h-16 flex-1 whitespace-pre-wrap break-words rounded-lg border border-[#E4E1DA] bg-[#F7F6F2] px-3 py-2 text-[13px] text-[#16151F]">
                          {editBooking.customerNote}
                        </p>
                      </div>
                    ) : null}

                    <div
                      className={`space-y-1.5 ${editBooking?.customerNote ? "" : "sm:col-span-2"}`}
                    >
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

                  {/* What is booked and what it costs (2026-10-01), as one
                    strip under the form — one row per rate when the session
                    crosses rates. New and existing bookings alike. */}
                  {seeded ? (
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
                          {rateRows}
                        </div>
                      ) : (
                        <p className="rounded-lg border border-dashed border-[#E4E1DA] px-3 py-2.5 text-[12px] text-[#8A8598]">
                          {isClosed
                            ? `Court hours were released when this booking was ${editBooking?.status}.`
                            : "Pick a court and a time to see the total."}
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
                  {/* New or unpaid booking (2026-10-01): pay on arrival is
                    the default, so the payment fields stay hidden until staff
                    switch on "Pay now". On an unpaid booking that is how it
                    gets paid — after Edit, like every other field. */}
                  {canSettle ? (
                    <>
                      <label
                        className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 ${
                          form.payNow
                            ? "border-[#1E3FBF] bg-[#EEF1FC]"
                            : "border-[#E4E1DA]"
                        }`}
                      >
                        <span className="min-w-0 flex-1 text-[13px] font-semibold text-[#16151F]">
                          Pay
                        </span>
                        <Switch
                          checked={form.payNow}
                          // Locked until Edit, like every other field.
                          disabled={readOnly}
                          onCheckedChange={(checked) =>
                            setForm({ ...form, payNow: checked === true })
                          }
                        />
                      </label>
                    </>
                  ) : null}

                  {/* Until Edit is pressed (2026-10-05), promo, credit, method
                  and reference show greyed out so the payment reads as
                  view-only; Edit brings them back. The summary card below
                  stays at full strength either way. */}
                  <fieldset
                    disabled={readOnly}
                    aria-label={readOnly ? "Payment (read-only)" : undefined}
                    className={`min-w-0 space-y-4 ${readOnly ? "opacity-60" : ""}`}
                  >
                    {/* Promo lives above the method, because it changes the number
                  staff are about to take money for. On a paid booking's edit
                  (2026-10-03) a code lowers the total: a smaller "Pay more", or
                  a refund that, like any cheaper edit, is shown and not moved.
                  A booking that already has a code keeps it — one code per
                  booking; it shows in the card below. */}
                    {!showPromo ? null : (
                      <div className="space-y-1.5">
                        <Label htmlFor="wi-promo">Promo Code</Label>
                        {keptCoupon ? (
                          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#1E3FBF] bg-[#F5F6F8] px-2.5 py-2">
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate text-[12.5px] font-semibold text-[#16151F]">
                                {keptCoupon.redeemCode}
                              </span>
                              <span className="truncate text-[11.5px] text-[#6B685F]">
                                {keptCoupon.name}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setCouponRemoved(true);
                                setPromoError(null);
                              }}
                              className="shrink-0 cursor-pointer text-[11.5px] font-semibold text-[#6B685F] underline hover:text-[#16151F]"
                            >
                              Remove
                            </button>
                          </div>
                        ) : appliedPromo ? (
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
                    is a method to pick at all. Credit or Cash / KHQR, one tap
                    (2026-10-05) — replaces the Credit checkbox and wallet
                    card; the balance rides on the Credit option. Always
                    shown, $0.00 for the General customer or before one is
                    picked, and never disabled — a balance that can't cover
                    the whole amount due (all-or-nothing) is caught on Save.
                    On a paid booking's edit Credit pays the "Pay more" extra
                    (2026-10-03). */}
                    {showCredit ? (
                      <div className="space-y-1.5">
                        <Label>Pay With</Label>
                        {/* No "Balance after" line under the toggle
                        (2026-10-07) — the Credit option already shows the
                        balance, and the summary shows what credit pays. */}
                        <ButtonGroup
                          value={creditTicked ? "credit" : "counter"}
                          onChange={(payWith) => {
                            setForm({
                              ...form,
                              applyCredit: payWith === "credit",
                            });
                            setCreditError(false);
                          }}
                          options={[
                            {
                              value: "credit",
                              label: `Credit · ${formatCurrency(shownCreditBalance)}`,
                              icon: (
                                <Wallet
                                  className="size-3.5 shrink-0"
                                  aria-hidden
                                />
                              ),
                            },
                            {
                              value: "counter",
                              label: "Cash / KHQR",
                              icon: (
                                <QrCode
                                  className="size-3.5 shrink-0"
                                  aria-hidden
                                />
                              ),
                            },
                          ]}
                        />
                        {/* Only after a Save attempt, and gone as soon as the
                        credit can pay (a cheaper booking) or Cash / KHQR is
                        picked. */}
                        {creditError && creditInvalid ? (
                          <p className="text-[11.5px] text-[#C0362C]">
                            {creditErrorMessage}
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    {/* Nothing is taken now on a pay-on-arrival booking, so there
                    is no method or receipt to record — both come with Mark as
                    Paid at check-in. */}
                    {payLater ? null : (
                      <>
                        <div className="space-y-1.5">
                          {/* Required on a new booking (2026-09-29), and on an
                        edit of a booking paid with a counter method. */}
                          <Label required={paymentMethodRequired}>
                            Payment Method
                          </Label>
                          <ButtonGroup
                            value={
                              paymentMethodLocked ? "" : form.paymentMethod
                            }
                            onChange={(paymentMethod) =>
                              setForm({ ...form, paymentMethod })
                            }
                            options={PAYMENT_METHOD_OPTIONS}
                            disabled={paymentMethodLocked}
                          />
                          {paidWithCreditLocked ? (
                            <p className="text-[11.5px] text-[#8A8598]">
                              Paid with credit — can&rsquo;t be changed on an
                              edit.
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
                            className="h-9"
                          />
                        </div>
                      </>
                    )}
                  </fieldset>

                  {/* The raw rows behind the summary, folded away: the card below
                  already answers the question, these are for checking it.
                  Edit-only (`hasSettlementHistory`), and placed above the card
                  so the booking amount stays the last thing in the column.
                  Read-only — an edit leaves collected money alone.
                  Hidden for now (client, 2026-10-02): flip
                  SHOW_PAYMENT_RECORDS to bring it back. */}
                  {SHOW_PAYMENT_RECORDS && hasSettlementHistory ? (
                    // Exempt from the read-only guard: opening it changes
                    // nothing, so staff can check the records without Edit.
                    <details
                      data-readonly-exempt
                      className="group rounded-lg border border-[#E4E1DA] text-[12.5px]"
                    >
                      <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-[12px] font-semibold text-[#6B685F] hover:text-[#16151F] [&::-webkit-details-marker]:hidden">
                        <span>
                          Payment records (
                          {settledPayments.length + creditLogs.length}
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
                                  {Number(p.allocateAmount) !== Number(p.amount)
                                    ? `${formatCurrency(p.allocateAmount)} of ${formatCurrency(p.amount)}`
                                    : formatCurrency(p.amount)}{" "}
                                  · {formatEnum(p.status)}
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
                  ) : priceLines.length > 0 || isClosed ? (
                    <div className="rounded-lg border border-[#E4E1DA] bg-[#F5F6F8] p-3">
                      {/* Every summary row is always shown (2026-10-05), with
                      "-" for an amount that is nothing, rather than rows that
                      come and go. No booking-info line on top (2026-10-07) —
                      the left column already shows it. */}
                      <div className="space-y-1 text-[12.5px]">
                        <div className="flex items-center justify-between text-[#6B685F]">
                          <span>Subtotal</span>
                          <span className="tabular-nums">
                            {formatCurrency(summarySubTotal)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[#6B685F]">
                          <span className="truncate">
                            Promo code
                            {summaryDiscount > 0 && promoCode
                              ? ` · ${promoCode}`
                              : ""}
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {summaryDiscount > 0
                              ? `-${formatCurrency(summaryDiscount)}`
                              : "-"}
                          </span>
                        </div>
                      </div>
                      {/* Credit, as how the booking was paid. No separate
                        "Total" row above it (2026-10-07) — the bold Total
                        below is the same figure. */}
                      <div className="mt-2 space-y-1 border-t border-[#E4E1DA] pt-2 text-[12.5px]">
                        {/* One row for all the credit on this booking: what
                          an earlier save spent plus what is spent now. */}
                        <div className="flex items-center justify-between text-[#6B685F]">
                          <span>Credit</span>
                          <span className="tabular-nums">
                            {creditUsed + creditApplied > 0
                              ? `-${formatCurrency(roundToCents(creditUsed + creditApplied))}`
                              : "-"}
                          </span>
                        </div>
                      </div>
                      {/* Last: the booking's total after promo — credit is
                        shown above as how it was paid, not taken off here. */}
                      <div className="mt-2 flex items-center justify-between border-t border-[#E4E1DA] pt-2 text-[13.5px] font-bold">
                        <span>Total</span>
                        <span className="tabular-nums">
                          {formatCurrency(totalBooking)}
                        </span>
                      </div>
                      {/* An edit that moved the price: the original amount stays
                        above, and the difference is the one thing to act on.
                        Saving doesn't collect or refund it — it tells staff —
                        unless Credit is ticked, which pays the extra. */}
                      {priceChange > 0 ? (
                        <>
                          <div className="mt-1 flex items-center justify-between text-[13.5px] font-bold text-[#C0362C]">
                            <span>Pay more</span>
                            <span className="tabular-nums">
                              {formatCurrency(priceChange)}
                            </span>
                          </div>
                          {payingExtraWithCredit ? (
                            <div className="mt-0.5 flex items-center justify-between text-[12.5px] text-[#6B685F]">
                              <span>Paid by credit</span>
                              <span className="tabular-nums">
                                {formatCurrency(extraDue)}
                              </span>
                            </div>
                          ) : null}
                        </>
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
        </div>
        <DialogFooter>
          {mode === "view" ? (
            <div className="flex items-center gap-2">
              {/* Next to Edit, and only while viewing (2026-10-05) — once
                  Edit is pressed the footer is about saving the change. */}
              {/* A closed (failed/cancelled) booking shows both actions
                  disabled (2026-10-13) rather than dropping them. */}
              {canCancelBooking(editBooking?.status) || isClosed ? (
                <Button
                  type="button"
                  variant="outline"
                  // Red (2026-10-07): it ends the booking, so it reads as the
                  // destructive action beside Edit.
                  className="border-[#C0362C] text-[#C0362C] hover:bg-[#C0362C]/10 hover:text-[#C0362C]"
                  onClick={() => setConfirmingCancel(true)}
                  disabled={saving || isClosed}
                >
                  Cancel Booking
                </Button>
              ) : null}
              {/* An unpaid booking is paid by Edit → "Pay now" → Save
                  (2026-10-01); there is no separate Mark as Paid. */}
              <Button
                onClick={() => setEditing(true)}
                disabled={!seeded || isClosed}
                variant="gradient"
              >
                Edit
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {mode === "edit" ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={discardGuard.ask}
                  disabled={saving}
                >
                  Discard
                </Button>
              ) : null}
              <Button
                onClick={submit}
                disabled={saving || !canSave}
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
        <CancelBookingDialog
          booking={confirmingCancel ? (editBooking ?? null) : null}
          onOpenChange={setConfirmingCancel}
          onCancelled={handleCancelled}
          // Inside the drawer: `nested` gives it its own backdrop, so the
          // drawer behind can't be clicked while it is open.
          nested
          overlayClassName="supports-backdrop-filter:backdrop-blur-xs"
        />
        <AlertDialog
          open={confirmingPayLater}
          onOpenChange={setConfirmingPayLater}
        >
          <AlertDialogContent
            // Inside the drawer: `nested` gives it its own backdrop, so the
            // drawer behind can't be clicked while it is open.
            nested
            overlayClassName="supports-backdrop-filter:backdrop-blur-xs"
          >
            {/* Pay on arrival (2026-10-02, option D "Big total"): the
              amount first — it is what staff say to the customer — then the
              booking as a short list. Confirm saves it Unpaid; × just
              closes and leaves the drawer as it was — the Pay button that
              switched "Pay" on for staff was removed (2026-10-05). */}
            <AlertDialogCancel
              variant="ghost"
              size="icon-sm"
              className="absolute top-2 right-2"
            >
              <XIcon />
              <span className="sr-only">Close</span>
            </AlertDialogCancel>
            <AlertDialogHeader className="place-items-start pr-8 text-left">
              <AlertDialogTitle className="text-[15px]">
                {editBookingId ? "Save without payment?" : "Pay on arrival?"}
              </AlertDialogTitle>
            </AlertDialogHeader>
            <AlertDialogDescription
              render={<div />}
              className="space-y-3 text-[12.5px] text-[#16151F]"
            >
              <div className="text-center">
                <div className="text-[12px] text-[#6B685F]">
                  Total due at check-in
                </div>
                <div className="mt-0.5 text-[32px] leading-tight font-bold tracking-tight tabular-nums">
                  {formatCurrency(subTotal)}
                </div>
              </div>
              {/* Option D (2026-10-02): customer and date too, so staff
                read the whole booking back before it is saved Unpaid. */}
              <dl className="grid grid-cols-[72px_1fr] gap-y-1.5 border-t border-[#E4E1DA] pt-3">
                <dt className="text-[#6B685F]">Customer</dt>
                <dd className="truncate font-medium">
                  {selectedCustomer?.name ?? "—"}
                </dd>
                <dt className="text-[#6B685F]">Date</dt>
                <dd className="font-medium">
                  {form.date
                    ? // A plain "YYYY-MM-DD": read and shown in UTC so the
                      // viewer's timezone can't shift it a day.
                      new Date(`${form.date}T00:00:00Z`).toLocaleDateString(
                        "en-GB",
                        {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                          timeZone: "UTC",
                        },
                      )
                    : "—"}
                </dd>
                <dt className="text-[#6B685F]">Court</dt>
                <dd className="font-medium">{selectedCourt?.code}</dd>
                <dt className="text-[#6B685F]">Time</dt>
                <dd className="font-medium">{formatHourRanges(form.hours)}</dd>
                <dt className="text-[#6B685F]">Rate</dt>
                {/* One line per rate when the session crosses rates. */}
                <dd className="space-y-0.5 font-medium tabular-nums">
                  {map(summaryLines, (l) => (
                    <div key={l.hourlyRate}>{summaryRateLabel(l)}</div>
                  ))}
                </dd>
                {/* Add-ons (2026-11-19): one line each, so the rows add up
                    to the total above. */}
                {addOnRows.length > 0 ? (
                  <>
                    <dt className="text-[#6B685F]">Add-ons</dt>
                    <dd className="space-y-0.5 font-medium tabular-nums">
                      {map(addOnRows, (a) => (
                        <div key={a.id}>
                          {a.quantity > 1 ? `${a.name} ×${a.quantity}` : a.name}
                          {" · "}
                          {formatCurrency(a.amount)}
                        </div>
                      ))}
                    </dd>
                  </>
                ) : null}
              </dl>
            </AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogAction
                variant="gradient"
                disabled={saving}
                onClick={() => {
                  setConfirmingPayLater(false);
                  handleSave();
                }}
              >
                Confirm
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
