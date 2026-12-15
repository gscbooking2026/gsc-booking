"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR, { mutate as globalMutate } from "swr";
import { toast } from "sonner";
import { Check, Coins } from "lucide-react";
import { track } from "@amplitude/unified";
import { ScreenHeader } from "../_components/screen-header";
import { useI18n } from "../_i18n/provider";
import { translateNow } from "../_i18n/store";
import { HeadingText } from "../_i18n/heading-text";
import {
  messageFromError,
  messageText,
  type UiMessage,
} from "../_i18n/ui-message";
import type { TextKey } from "../_i18n/types";
import { formatDuration, formatDurationHours, formatShortDate, weekdayShort } from "../_i18n/dates";
import { CourtTypeIcon } from "../_components/court-type-icon";
import { SummaryRow } from "../_components/summary-row";
import { PaymentMethodCard } from "../_components/payment-method-card";
import { AddOnsList, type AddOnPicks } from "../_components/add-ons-list";
import {
  BookingTicket,
  TicketRow,
  ticketDate,
} from "../_components/booking-ticket";
import {
  BookCourtStepSkeleton,
  CourtListSkeleton,
  CourtTypeSkeleton,
  DateStripSkeleton,
  TimeGridSkeleton,
} from "./book-skeletons";
import {
  courtSessionTotal,
  freeStartMarks,
  lowestHourlyRate,
  pickedCourtIds,
} from "./multi-court";
import {
  isAbaDeeplink,
  openAbaApp,
  paymentOptionFor,
} from "../_components/aba-checkout";
import { AbaHandoff } from "../_components/aba-handoff";
import {
  useAbaPopupCheckout,
  type AbaPopupCheckout,
} from "../_components/aba-popup-checkout";
import { useClientToday } from "../_lib/use-client-today";
import { paidWithLabel } from "../_lib/booking-detail";
import { haptic } from "../_lib/telegram";
import {
  CustomerFetchError,
  customerFetcher,
  customerPost,
  customerPostInTap,
} from "../_lib/api";
import {
  POLL_INTERVAL_MS,
  isCheckoutClosed,
  isDefinitivePollFailure,
  abandonRetryDelayMs,
  shouldRetryAbandon,
} from "../_lib/payment-poll";
import { formatCurrency } from "@/lib/format";
import { splitForPayWith, type PayWith } from "@/lib/core/payment-split";
import {
  SESSION_DURATIONS_MINUTES,
  floorToHour,
  halfHoursFromStart,
  hhmmTo12Hour,
  hhmmToMinutes,
  minutesToHHMM,
} from "@/lib/time";
import type {
  AvailabilityResponse,
  AvailableCourt,
  BookingAddOnLine,
  CustomerAddOn,
  CustomerBranch,
  CustomerProfile,
  VenueSummary,
} from "../_lib/types";

/** Longest customer note the API accepts (lib/core/bookings.ts). */
const CUSTOMER_NOTE_MAX = 100;

// Courts and duration first, then the time (multi-court booking, 2026-12-04).
type Step =
  | "court"
  | "time"
  | "add-ons"
  | "payment"
  | "booked"
  | "credited";

/** Said when the checkout runs out with the ABA popup still open
 *  (2026-10-12; was the "Couldn't confirm" screen). Not a failure: a payment
 *  landing later still arrives as credit, and the bot says so
 *  (credit-notice.ts). */
const CHECKOUT_TIMED_OUT: TextKey = "book.errors.timedOut";

const MIN_DURATION_MINUTES = Math.min(...SESSION_DURATIONS_MINUTES);
const MAX_DURATION_MINUTES = Math.max(...SESSION_DURATIONS_MINUTES);

// The poll pace and the expired-payment grace window live in
// _lib/payment-poll.ts, shared with the top-up confirming
// card; re-exported so their tests stay here.
export {
  EXPIRED_GRACE_MS,
  POLL_INTERVAL_MS,
  hasExhaustedExpiredGrace,
} from "../_lib/payment-poll";

/** An ABA booking-payment checkout in flight — the booking counterpart of
 *  topup-sheet.tsx's `Checkout`. Self-contained on purpose: everything the
 *  poll and the receipt need (`tranId`, `amount`, `bookingNo`, `court`) is
 *  captured into this one object at the moment the checkout starts. Desktop
 *  needs nothing of ABA's — its popup opens by `tranId`; phones also carry
 *  ABA's app link for AbaHandoff (2026-11-12). */
type BookingCheckout = {
  tranId: string;
  /** Phones only: the `abamobilebank://` link AbaHandoff opens. Null on
   *  desktop, where ABA's popup is the checkout. */
  deeplink: string | null;
  /** iPhone: Pay already opened the ABA app from its tap (2026-11-12). */
  appOpened: boolean;
  amount: number;
  /** Every booking number of the checkout, joined ("GSC-0939, GSC-0940"). */
  bookingNo: string;
  /** The picked courts' codes, joined. */
  court: string;
  /** Each picked court with its price, for the receipt's rows (2026-12-14). */
  courtLines: { code: string; amount: number }[];
  /** The credit half of a split payment, in dollars — 0 when nothing was
   *  applied. Task 5 debits credits at settlement, not at checkout-open time,
   *  so this is display-only: it tells the confirming screen and the receipt
   *  what the credit side of the waterfall was, never what has actually left
   *  the balance yet. */
  creditApplied: number;
  /** Carried for the receipt the poll builds when this settles — the ABA path
   *  never returns to `confirmBooking`, so anything the receipt needs has to
   *  be captured here, at checkout-open time, alongside `creditApplied`. */
  promoCode: string | null;
  discount: number;
  /** The add-on lines (2026-11-18), for the receipt's rows. */
  addOns: BookingAddOnLine[];
  /** When ABA's checkout stops being payable — the poll's cut-off. */
  expiresAtMs: number | null;
};

/**
 * Whether a poll status ends the booking-payment poll.
 *
 * `confirmed` and `failed` are the only two — in particular `expired` is
 * deliberately NOT terminal. An expired booking payment stays claimable (see
 * `claimableStatesFor` in lib/core/payments.ts): the customer may already
 * have paid, and our hold timer lapsing doesn't unmake that — a
 * later poll (or the push-back webhook) can still settle it, confirming the
 * booking if the court hold is still valid or crediting the customer instead
 * if it already lapsed. Treating `expired` as a failure here would tell the
 * customer their payment failed while it may still land, and would invite a
 * second payment for a booking that might already be paid for — exactly the
 * failure class this whole design exists to prevent (see topup-sheet.tsx's
 * identical `stillConfirming` handling, which this mirrors).
 */
export function isTerminalBookingPaymentStatus(status: string): boolean {
  return status === "confirmed" || status === "failed";
}

/**
 * Which figure the bold total row shows.
 *
 * The spec (docs/superpowers/specs/2026-09-17-split-payment-booking-design.md,
 * UI section) is binding on the figure: the bank amount belongs IN the total
 * row. The card used to render "Credits applied −$15.00" and then a bold
 * "Total $21.60" — the gross figure, the biggest number on screen, directly
 * under the deduction it ignores. A customer reading that would not believe
 * their credits had been applied at all. The bold row is the amount to pay
 * NOW, always — so "Total" names the net figure, never the pre-credit gross.
 *
 * The label is now that one word in both cases. The spec had the row read
 * "Paid with credits" when nothing was owed to the bank; the client asked for
 * a single, constant label instead, on the grounds that the row's job is to
 * be the last number you read and a label that changes shape underneath it
 * makes the reader re-parse the row. What credits did is stated one line
 * above, on the credits row, which is where a customer looks for it.
 *
 * The branch that remains is the only one that ever mattered: WHICH figure.
 *
 * Pure and exported so it can be pinned by a test: this repo's vitest runs a
 * node environment with no jsdom and React components are not unit-tested, so
 * the only way a UI money rule gets a test is to not live in the JSX.
 */
export function paymentTotalRow(
  bankDue: number,
  payable: number,
): { label: TextKey; amount: number } {
  return {
    label: "book.summary.total",
    amount: bankDue > 0 ? bankDue : payable,
  };
}

/** Why a booking payment came back as credit — mirrors `CreditedReason` in
 *  lib/core/payments.ts, which is where the value is decided. */
export type CreditedReason = "hold-expired" | "balance-spent" | null;

/**
 * The words on the "you've been credited" screen, per reason, as dictionary
 * keys (`book.credited.*`) the screen translates.
 *
 * There are two ways to land here and they are not the same story:
 *
 *  - `hold-expired` — the hold really did lapse before the bank approved the
 *    payment. The court was released; the money came back as credit.
 *  - `balance-spent` — the hold was still perfectly valid. Another split
 *    booking settled first and spent the balance this one had promised, so
 *    this booking was released rather than handing over a court for less than
 *    it cost. The customer's credits were NEVER taken. Telling them a hold
 *    expired is simply untrue about their own money, and it buries the thing
 *    they would most want to know.
 *  - `null` — credited for a cause this client doesn't recognise. Say what
 *    happened and assert no cause; never guess one.
 */
export function creditedScreenCopy(reason: CreditedReason): {
  body: TextKey;
  detail: { label: TextKey; value: TextKey } | null;
} {
  if (reason === "hold-expired") {
    return {
      body: "book.credited.holdExpiredBody",
      detail: {
        label: "book.credited.reasonLabel",
        value: "book.credited.holdExpiredReason",
      },
    };
  }
  if (reason === "balance-spent") {
    return {
      body: "book.credited.balanceSpentBody",
      detail: {
        label: "book.credited.yourCreditsLabel",
        value: "book.credited.creditsNotTaken",
      },
    };
  }
  return {
    body: "book.credited.unknownBody",
    detail: null,
  };
}

/** The court cards' checkbox (multi-court booking, 2026-12-04) — Round 7's
 *  radio dot (docs/DESIGN.md → Booking flow) made square, since several
 *  courts can be picked. */
function CheckBox({ selected }: { selected: boolean }) {
  return (
    <span
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 ${
        selected ? "border-brand-blue bg-brand-blue" : "border-[#E1DDD3]"
      }`}
    >
      {selected ? (
        <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />
      ) : null}
    </span>
  );
}

/** The seven days from `start` (YYYY-MM-DD), as the date strip's range. */
function daysFrom(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(`${start}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + i);
    return date.toISOString().slice(0, 10);
  });
}

/** Wall-clock "now" in the viewer's own timezone, as "HH:MM" — same format
 *  and same local-time basis as a booking hour mark. */
function nowHHMM(): string {
  const now = new Date();
  return `${now.getHours().toString().padStart(2, "0")}:${now.getMinutes().toString().padStart(2, "0")}`;
}

/** `marks` less the ones already past when the date is today — only today's
 *  own marks can be in the past; a future date's hours are never affected by
 *  what time it is right now. */
function withoutPastMarks(marks: Set<string>, isToday: boolean): Set<string> {
  if (!isToday) return marks;
  const nowMinutes = hhmmToMinutes(nowHHMM());
  for (const mark of marks) {
    if (hhmmToMinutes(mark) < nowMinutes) marks.delete(mark);
  }
  return marks;
}

/**
 * The booking wizard: courts and duration → time → add-ons (when the branch
 * has any) → summary, then Booked (multi-court booking, 2026-12-04). Reads
 * real data from /api/customer/* and submits through POST
 * /api/customer/bookings — one or more courts in one checkout, one booking
 * per court. Payment is a server-owned waterfall (promo, then
 * credits, then ABA for whatever's left) — this component never chooses a
 * method, it only renders the breakdown the server returns.
 */
/** Owns ABA's checkout popup (Telegram Desktop/Web) so its script and form
 *  stay mounted whichever screen BookWizard returns early with. */
export function BookClient() {
  const abaPopup = useAbaPopupCheckout();
  return (
    <>
      {abaPopup.element}
      <BookWizard abaPopup={abaPopup} />
    </>
  );
}

/** Most /abandon attempts for one closed checkout (~5 min of backoff) —
 *  past that, the hold sweep ends it anyway. */
const MAX_ABANDON_ATTEMPTS = 30;

/**
 * Expires a booking whose ABA popup the customer closed (2026-10-07), in the
 * background: the customer is already back on the wizard and is never kept
 * waiting on this. `/abandon` asks ABA once and, unless it was paid after
 * all, marks the booking `expired` and frees the court at once — retried
 * through a dropped connection or a server blip (not a 4xx, the server's
 * final answer), so it doesn't fall back to the hold running out.
 */
async function expireClosedCheckout(checkout: BookingCheckout) {
  for (let attempt = 0; attempt < MAX_ABANDON_ATTEMPTS; attempt++) {
    try {
      const res = await customerPost<{
        outcome: "paid" | "released" | "unchanged";
      }>(`/api/customer/payments/${checkout.tranId}/abandon`);
      if (res.outcome === "paid") {
        // Paid just before closing: the booking stands. They have moved on
        // from the screen that would show the receipt, so say it here — in
        // the language chosen by now, which may be minutes later.
        toast.success(
          translateNow("book.summary.paymentReceived", {
            no: checkout.bookingNo,
          }),
        );
        globalMutate("/api/customer/me");
      }
      globalMutate(
        (key) =>
          typeof key === "string" &&
          (key.startsWith("/api/customer/availability") ||
            key === "/api/customer/bookings"),
      );
      return;
    } catch (e) {
      if (!shouldRetryAbandon(e)) return;
      await new Promise((r) => setTimeout(r, abandonRetryDelayMs(attempt)));
    }
  }
}

function BookWizard({ abaPopup }: { abaPopup: AbaPopupCheckout }) {
  const router = useRouter();
  const { t, heading, lang } = useI18n();
  const searchParams = useSearchParams();
  const presetCourtTypeId = searchParams.get("courtTypeId");
  const presetBranchId = searchParams.get("branchId");

  const [step, setStep] = useState<Step>("court");

  const today = useClientToday();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const days = useMemo(() => (today ? daysFrom(today, 7) : []), [today]);
  const date = selectedDate ?? today;

  // Branch is chosen on Home (branch cards link to /book?branchId=…).
  const selectedBranchId = presetBranchId;
  const [courtTypeId, setCourtTypeId] = useState<string | null>(
    presetCourtTypeId,
  );
  const [startTime, setStartTime] = useState<string | null>(null);
  const [duration, setDuration] = useState(60);
  // The picked courts' ids (2026-12-04), in tap order — `pickedCourts` below
  // puts them in court order.
  const [courtIds, setCourtIds] = useState<string[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);

  // The ABA checkout in flight, if any — see the `BookingCheckout` type.
  // Non-null only while ABA's popup is up: set right after `confirmBooking()`
  // starts one. Setting it back to null (the popup closed — leaveCheckout —
  // or the poll settling) also stops the poll effect below, which is keyed
  // on it. Not resumed after leaving the app (resume removed 2026-10-07): a
  // payment made meanwhile still settles through ABA's push-back.
  const [bookingCheckout, setBookingCheckout] =
    useState<BookingCheckout | null>(null);

  // The customer's pick on the payment step (2026-10-05). Starts on ABA
  // KHQR (2026-11-20); the customer can switch to Credit.
  const [payWith, setPayWith] = useState<PayWith | null>("khqr");
  // Set when Pay is pressed with Credit picked and a balance that can't
  // cover it (2026-10-07): shows the message under the Credit row, cleared by
  // the next pick.
  const [creditShortShown, setCreditShortShown] = useState(false);
  const creditShortRef = useRef<HTMLParagraphElement>(null);

  const [promoInput, setPromoInput] = useState("");
  // The customer's optional note, under the summary card (2026-11-20).
  const [customerNote, setCustomerNote] = useState("");
  const [applyingPromo, setApplyingPromo] = useState(false);
  const [promoError, setPromoError] = useState<UiMessage | null>(null);
  // Drives the bottom spacer only (see `revealPromoField`), never the Confirm
  // bar itself — moving a live tap target out from under a finger mid-tap is
  // how the APPLY button would start missing.
  const [promoFocused, setPromoFocused] = useState(false);
  // Set only by a successful APPLY. `discount`, `creditApplied` and `bankDue`
  // are the server's numbers, never ones computed in the browser, and `key`
  // records the selection it was quoted against so a stale quote can be
  // spotted rather than trusted.
  const [promo, setPromo] = useState<{
    code: string;
    name: string;
    discount: number;
    creditApplied: number;
    bankDue: number;
    key: string;
  } | null>(null);
  // Add-ons picked on their own step (2026-11-20; was a sheet on the payment
  // step, 2026-11-18).
  const [addOnPicks, setAddOnPicks] = useState<AddOnPicks>({});
  // Height of the Add-ons step's fixed footer, so the list can scroll clear
  // of it — the footer grows with each picked add-on.
  const [addOnsFooterHeight, setAddOnsFooterHeight] = useState(0);

  // Each step is a full-page view — jump back to the top on every step
  // change (Continue, back, or reaching the receipt) so the user doesn't
  // land mid-scroll on the new screen. The processing screen below is a
  // fourth full-page view that shares the "payment" step, so it needs the
  // same treatment when `submitting` flips.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [step, submitting]);
  const [receipt, setReceipt] = useState<{
    /** Every booking number, joined ("GSC-0939, GSC-0940"). */
    bookingNo: string;
    /** The picked courts' codes, joined. */
    court: string;
    /** Each picked court with its price — one receipt row each (2026-12-14). */
    courtLines: { code: string; amount: number }[];
    total: number;
    paidVia: "credits" | "aba";
    // The credit half of the waterfall, in dollars — 0 for a pure-credits or
    // pure-ABA payment. Only meaningful (and only rendered) alongside
    // `paidVia === "aba"`: that combination is what makes the payment a
    // split, and `total` on that path is already the bank half
    // (`bookingCheckout.amount`), so the two together are exactly the two
    // receipt rows a split needs — no separate "grand total" field required.
    creditApplied: number;
    /** The code the customer typed, or null if none was applied. Taken from
     *  client state rather than the server: the client is what sent it, and a
     *  promo the waterfall refuses throws out of `confirmBooking` before any
     *  receipt exists, so a code that reaches here is one the server honoured. */
    promoCode: string | null;
    /** What that code actually took off, as `breakdown.discount` reported it —
     *  always the server's own `discountTotal`, never the APPLY quote's
     *  prediction, which was computed earlier against a separately-read price. */
    discount: number;
    /** Add-on lines (2026-11-18), shown under the court line item. */
    addOns: BookingAddOnLine[];
  } | null>(null);
  // C2: the other outcome a "confirmed" ABA booking payment can resolve to —
  // the customer was credited instead of booked. Deliberately carries no
  // booking id or court code: there is no booking to show, per the fix's
  // requirement. It DOES carry the reason: two different things land here
  // (the hold lapsing, and the balance being spent by a booking that settled
  // first) and only one of them involves a hold expiring at all.
  const [creditedInfo, setCreditedInfo] = useState<{
    amount: number;
    reason: CreditedReason;
  } | null>(null);

  // The poll's own check, run on demand — see the end of the poll effect.
  const checkNowRef = useRef<(() => Promise<void>) | null>(null);

  // Poll only while an ABA checkout is active. Tied to `bookingCheckout`
  // alone (not `step`) so leaving the confirming screen — the checkout
  // settling, one way or the other — stops the interval immediately, the
  // same guarantee topup-sheet.tsx's poll makes for its sheet's `open` flag.
  useEffect(() => {
    if (!bookingCheckout) return;
    // Set once this checkout has resolved, so a check run on return from the
    // ABA app (checkNow below) and an interval tick landing together can't
    // resolve it twice.
    let done = false;
    const finish = () => {
      done = true;
      clearInterval(timer);
    };
    // The checkout closed with the popup still open — the countdown hit
    // 0:00 or a poll read `expired` (user, 2026-09-29: no extra wait). No
    // screen of its own any more (2026-10-12): the popup closes (clearing
    // `bookingCheckout` does that) and the customer is back on the summary,
    // picks intact, Pay ready to try again — the same place closing the
    // popup themselves leaves them — with a toast and the banner saying
    // what happened. A payment landing later still becomes credit.
    const resolveTimedOut = () => {
      finish();
      setBookingCheckout(null);
      haptic("medium");
      // translateNow, not `t`: this closure outlives a language switch.
      toast.error(translateNow(CHECKOUT_TIMED_OUT));
      setError({ key: CHECKOUT_TIMED_OUT });
      // The booking is `expired` and its slots are gone; a late settlement
      // would land as credit. Bookings, balance and the court list are all
      // stale.
      globalMutate(
        (key) =>
          typeof key === "string" &&
          (key.startsWith("/api/customer/availability") ||
            key === "/api/customer/bookings" ||
            key === "/api/customer/me"),
      );
    };
    const check = async () => {
      if (done) return;
      try {
        const res = await customerFetcher<{
          status: string;
          settledAs: string | null;
          creditedReason: CreditedReason;
        }>(`/api/customer/payments/${bookingCheckout.tranId}`);
        if (done) return;
        if (isTerminalBookingPaymentStatus(res.status)) {
          finish();
          if (res.status === "confirmed" && res.settledAs === "credit") {
            // C2: the customer was credited rather than booked. They do NOT
            // hold the court `bookingCheckout` was opened for; showing the
            // ordinary receipt here is exactly the bug this branch fixes.
            // `creditedReason` decides which of the two true stories the
            // screen tells — it is never assumed.
            setCreditedInfo({
              amount: bookingCheckout.amount,
              reason: res.creditedReason ?? null,
            });
            setStep("credited");
            globalMutate("/api/customer/bookings");
            globalMutate("/api/customer/me");
          } else if (res.status === "confirmed") {
            setReceipt({
              bookingNo: bookingCheckout.bookingNo,
              court: bookingCheckout.court,
              courtLines: bookingCheckout.courtLines,
              total: bookingCheckout.amount,
              paidVia: "aba",
              creditApplied: bookingCheckout.creditApplied,
              promoCode: bookingCheckout.promoCode,
              discount: bookingCheckout.discount,
              addOns: bookingCheckout.addOns,
            });
            setStep("booked");
            track("Booking Confirmed");
            globalMutate("/api/customer/bookings");
            globalMutate("/api/customer/me");
          } else {
            // `failed` is terminal for every purpose (claimableStatesFor) —
            // only here is it correct to stop polling and invite a retry.
            setError({ key: "book.errors.paymentFailed" });
          }
          setBookingCheckout(null);
        } else if (
          isCheckoutClosed(res.status, bookingCheckout.expiresAtMs, Date.now())
        ) {
          // Stays claimable — see isTerminalBookingPaymentStatus — so this is
          // never a failure and never says so.
          resolveTimedOut();
        }
        // Any other status (pending) — and a dropped/errored request below —
        // is not a failed payment. Keep polling.
      } catch (e) {
        if (done) return;
        if (isDefinitivePollFailure(e)) {
          // The server answered — this was not a dropped request — with a
          // definitive error. Unlike a network hiccup, or PayWay itself
          // blipping (mapped to 503, not 500), retrying this same poll will
          // fail identically forever, so surface it and stop.
          finish();
          // `e` is a CustomerFetchError here, so this is always its own
          // text (the server's, or our translated fallback), never the
          // book.errors.paymentFailed fallback — unless the server's text
          // is empty.
          setError(messageFromError(e, "book.errors.paymentFailed"));
          setBookingCheckout(null);
          return;
        }
        // A 503 (PayWay itself blipped), any other non-500 status, or a
        // dropped poll (no response at all) — none of these is a failed
        // payment. Keep polling — unless the checkout has closed meanwhile.
        if (isCheckoutClosed(null, bookingCheckout.expiresAtMs, Date.now())) {
          resolveTimedOut();
        }
      }
    };
    const timer = setInterval(check, POLL_INTERVAL_MS);
    // Back from the ABA app (2026-11-11): AbaHandoff asks for a
    // check at once instead of waiting up to a whole interval — iOS pauses
    // timers while ABA is in front — and shows its loading until it lands.
    checkNowRef.current = check;
    return () => {
      done = true;
      clearInterval(timer);
      if (checkNowRef.current === check) checkNowRef.current = null;
    };
  }, [bookingCheckout]);

  // ABA's popup shows the QR for `bookingCheckout`. Every way that ends —
  // failed, timed out, the back control, "book another" — clears it, so this
  // one effect covers them all. A no-op when the popup was never opened
  // (credits-only bookings).
  //
  // Except paid (2026-11-11): ABA's own success screen stays up over the
  // receipt until the customer leaves it — its button closes it quietly
  // (useAbaPopupCheckout). "Book another" from there (step back to court)
  // still closes it.
  const closeAbaPopup = abaPopup.close;
  useEffect(() => {
    if (!bookingCheckout && step !== "booked" && step !== "credited") {
      closeAbaPopup();
    }
  }, [bookingCheckout, step, closeAbaPopup]);

  const { data: me } = useSWR<{ customer: CustomerProfile }>(
    "/api/customer/me",
    customerFetcher,
  );
  const { data: venue } = useSWR<VenueSummary>(
    "/api/customer/venue",
    customerFetcher,
  );
  const { data: branches } = useSWR<{ branches: CustomerBranch[] }>(
    "/api/customer/branches",
    customerFetcher,
  );
  // Nothing picked yet defaults to the first branch, derived during render —
  // same pattern as activeCourtTypeId below (no state to "correct" here).
  const activeBranchId = selectedBranchId ?? branches?.branches[0]?.id ?? null;

  // What the branch offers as add-ons (2026-11-18). None = no Add-ons row.
  const { data: addOnsData } = useSWR<{ addOns: CustomerAddOn[] }>(
    activeBranchId ? `/api/customer/add-ons?branchId=${activeBranchId}` : null,
    customerFetcher,
  );

  // No refocus/reconnect refresh on the payment step (2026-10-08): the
  // customer is reviewing a court they already picked, and a refresh there
  // used to flash "That court was just taken" with no action of theirs —
  // e.g. on switching back to Telegram. Pay is the check: the server refuses
  // a taken court with a 409 (the booking_slots unique index), and only then
  // does the screen say so (confirmBooking).
  const { data: availability } = useSWR<AvailabilityResponse>(
    date && activeBranchId
      ? `/api/customer/availability?date=${date}&branchId=${activeBranchId}`
      : null,
    customerFetcher,
    {
      revalidateOnFocus: step !== "payment",
      revalidateOnReconnect: step !== "payment",
    },
  );

  const courtTypes = availability?.courtTypes ?? [];
  // Nothing picked yet defaults to the first sport, derived during render
  // rather than an effect + setState (no state to "correct" here).
  const activeCourtTypeId = courtTypeId ?? courtTypes[0]?.id ?? null;

  // Filtered to the chosen sport — the source for time/duration/court eligibility.
  const courts = useMemo(
    () =>
      (availability?.courts ?? []).filter(
        (c) => c.courtType.id === activeCourtTypeId,
      ),
    [availability, activeCourtTypeId],
  );

  // The picked courts in court order — the availability list's order, which
  // is the order the bookings are made in (2026-12-04). A picked court gone
  // from the list since (put under maintenance) is missing here; see
  // `courtGone`.
  const pickedCourts = useMemo(
    () => courts.filter((c) => courtIds.includes(c.id)),
    [courts, courtIds],
  );

  // The starts free on every picked court for the whole session (2026-12-04).
  const availableMarks = useMemo(
    () =>
      withoutPastMarks(freeStartMarks(pickedCourts, duration), date === today),
    [pickedCourts, duration, date, today],
  );

  // Every hourly block in the day, available or not — unavailable ones render
  // muted/disabled rather than being hidden (docs/DESIGN.md → Booking flow).
  const allHourBlocks = useMemo(
    () =>
      [
        ...new Set(
          pickedCourts.flatMap((c) => c.hours.map((h) => floorToHour(h.hour))),
        ),
      ].sort(),
    [pickedCourts],
  );

  const selectedBlock = startTime ? floorToHour(startTime) : null;
  const subOptions = selectedBlock
    ? [selectedBlock, minutesToHHMM(hhmmToMinutes(selectedBlock) + 30)].filter(
        (mark) => availableMarks.has(mark),
      )
    : [];

  // Picking an hour block can reveal the "Start time" half-hour picker below
  // it — scroll it into view so the user notices there's another choice to
  // make before "Continue" lights up.
  const startTimeSectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (subOptions.length > 1) {
      startTimeSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBlock]);

  /**
   * Lifts the promo field clear of the Confirm bar when it takes focus.
   *
   * That bar is `fixed bottom-0`, and an open keyboard pins it just above the
   * keyboard — exactly where the browser parks a newly focused field, so the
   * code being typed ends up underneath it. Centring the row puts the whole
   * viewport's worth of space between the two.
   *
   * Only the summary card and a short spacer sit below the promo row, which is
   * less than half a screen — not enough scroll range to lift it to the centre
   * on its own, so `promoFocused` grows the spacer first. The delay lets both
   * that reflow and the keyboard animation finish; scrolling during either is
   * undone by the browser's own focus scroll.
   */
  const promoFieldRef = useRef<HTMLDivElement>(null);
  function revealPromoField() {
    setPromoFocused(true);
    setTimeout(() => {
      promoFieldRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }, 300);
  }

  // The court rows of the step 3 footer and step 4 summary: one per picked
  // court, in court order, with that court's price for the session
  // (2026-12-04). The duration has its own "Duration" row (2026-11-21).
  const courtLines = startTime
    ? pickedCourts.map((court) => ({
        id: court.id,
        code: court.code,
        amount: courtSessionTotal(court, startTime, duration),
      }))
    : [];
  const durationText = formatDurationHours(duration, lang);

  const total =
    Math.round(courtLines.reduce((sum, l) => sum + l.amount, 0) * 100) / 100;

  // The picked add-ons the branch still offers, priced price × quantity, and
  // × the picked hours when charged per hour (2026-11-18). Display only — the
  // server prices them again from its own list when the booking is made or a
  // promo is quoted.
  const branchAddOns = addOnsData?.addOns ?? [];
  // Whether the Add-ons step is part of this booking flow (2026-11-20).
  const hasAddOns = branchAddOns.length > 0;
  const bookingHours = duration / 60;
  const addOnLines = branchAddOns
    .filter((a) => addOnPicks[a.id])
    .map((a) => {
      const hours = a.priceUnit === "hour" ? bookingHours : null;
      return {
        id: a.id,
        name: a.name,
        quantity: addOnPicks[a.id],
        hours,
        amount: Math.round(a.price * addOnPicks[a.id] * (hours ?? 1) * 100) / 100,
      };
    });
  const addOnsTotal =
    Math.round(addOnLines.reduce((sum, l) => sum + l.amount, 0) * 100) / 100;
  // Court + add-ons: what the promo is taken off.
  const subTotal = Math.round((total + addOnsTotal) * 100) / 100;

  // A quote is priced against one exact selection, so changing the courts,
  // start time, duration, date, branch or add-ons has to invalidate it.
  // Comparing the two rather than clearing the state on change means a
  // customer who changes their mind and changes it back doesn't lose the code
  // they already applied — the same selection is the same price, so the same
  // quote still holds. The ids are sorted, so tap order doesn't count.
  const selectionKey = [
    [...courtIds].sort().join(","),
    startTime,
    duration,
    date,
    activeBranchId,
    activeCourtTypeId,
    addOnLines.map((l) => `${l.id}x${l.quantity}`).join(","),
  ].join("|");
  const appliedPromo = promo && promo.key === selectionKey ? promo : null;

  // `subTotal` is what the court hours and add-ons cost; `payable` is what the
  // customer is actually charged once a promo code is applied. The discount is
  // the server's — it only reaches the add-ons a coupon may discount.
  const discount = appliedPromo ? Math.min(appliedPromo.discount, subTotal) : 0;
  const payable = Math.round((subTotal - discount) * 100) / 100;

  // Step 1 has no start time yet, so only the min and max limit +/−.
  const canDecreaseDuration = duration - 30 >= MIN_DURATION_MINUTES;
  const canIncreaseDuration = duration + 30 <= MAX_DURATION_MINUTES;

  const branchName =
    (activeBranchId &&
      branches?.branches.find((b) => b.id === activeBranchId)?.name) ||
    venue?.branch.name ||
    "";
  // Step 2's eyebrow: the day, the length and the branch (2026-12-04).
  const contextLine = date
    ? `${formatShortDate(date, lang)} · ${durationText} · ${branchName}`
    : undefined;
  // The summary card's own when-line. The header eyebrow above it is a
  // breadcrumb the customer scrolls past; this card is the thing they read
  // before paying, so the slot they are buying — day, start AND end — is
  // stated inside it rather than left to be reconstructed from the header
  // plus the duration on the court row.
  const whenLine =
    date && startTime
      ? `${formatShortDate(date, lang)} · ${hhmmTo12Hour(startTime)}–${hhmmTo12Hour(minutesToHHMM(hhmmToMinutes(startTime) + duration))}`
      : undefined;

  function pickCourtType(id: string) {
    haptic();
    setCourtTypeId(id);
    setStartTime(null);
    setCourtIds([]);
  }

  function pickDate(day: string) {
    haptic();
    setSelectedDate(day);
    setStartTime(null);
  }

  function pickStartTime(mark: string | null) {
    setStartTime(mark);
    // A 409 message from Pay (see confirmBooking) is about the time it
    // refused; a new pick answers it.
    setError(null);
  }

  function pickHourBlock(block: string) {
    if (!availableMarks.has(block)) return;
    haptic();
    const halfHour = minutesToHHMM(hhmmToMinutes(block) + 30);
    const options = [block, halfHour].filter((mark) =>
      availableMarks.has(mark),
    );
    pickStartTime(options[0] ?? null);
  }

  /** Keeps the start time while it is still free on every picked court for
   *  the whole session; lets it go once a change of courts or duration means
   *  it isn't (2026-12-04). */
  function keepStartIfFree(picked: AvailableCourt[], minutes: number) {
    if (
      startTime &&
      !withoutPastMarks(freeStartMarks(picked, minutes), date === today).has(
        startTime,
      )
    ) {
      setStartTime(null);
    }
  }

  function stepDuration(deltaMinutes: number) {
    const next = duration + deltaMinutes;
    if (next < MIN_DURATION_MINUTES || next > MAX_DURATION_MINUTES) return;
    haptic();
    setDuration(next);
    keepStartIfFree(pickedCourts, next);
  }

  function toggleCourt(id: string) {
    haptic();
    // From the courts on screen, so a picked court that has since gone
    // (`courtGone`) is let go rather than kept out of reach.
    const shown = pickedCourts.map((c) => c.id);
    const next = shown.includes(id)
      ? shown.filter((c) => c !== id)
      : [...shown, id];
    setCourtIds(next);
    keepStartIfFree(
      courts.filter((c) => next.includes(c.id)),
      duration,
    );
  }

  /** The selection both /api/customer/bookings and the promo quote take — one
   *  definition so a quote can never describe a different booking than the one
   *  that gets created. */
  function selectionBody() {
    if (!date || !startTime || pickedCourts.length === 0) return null;
    return {
      // Court order, not tap order (2026-12-04).
      courtIds: pickedCourts.map((c) => c.id),
      date,
      hours: halfHoursFromStart(startTime, duration),
      pricingMode: "full_court" as const,
      ...(addOnLines.length > 0
        ? {
            addOns: addOnLines.map((l) => ({
              addOnId: l.id,
              quantity: l.quantity,
            })),
          }
        : {}),
    };
  }

  async function applyPromo() {
    const selection = selectionBody();
    const code = promoInput.trim();
    if (!selection || !code) return;
    haptic();
    setApplyingPromo(true);
    setPromoError(null);
    try {
      const quote = await customerPost<{
        discount: number;
        creditApplied: number;
        bankDue: number;
        coupon: { redeemCode: string; name: string } | null;
      }>("/api/customer/coupons/apply", { ...selection, redeemCode: code });
      if (!quote.coupon) return;
      setPromo({
        code: quote.coupon.redeemCode,
        name: quote.coupon.name,
        discount: quote.discount,
        creditApplied: quote.creditApplied,
        bankDue: quote.bankDue,
        key: selectionKey,
      });
      setPromoInput(quote.coupon.redeemCode);
    } catch (e) {
      setPromoError(messageFromError(e, "book.errors.promoFailed"));
    } finally {
      setApplyingPromo(false);
    }
  }

  function removePromo() {
    haptic();
    setPromo(null);
    setPromoInput("");
    setPromoError(null);
  }

  /** The customer closed ABA's popup (2026-10-07): they are not paying this
   *  checkout. The screen is theirs again at once — change the time, the
   *  court, pay again — and the booking is expired in the background
   *  (`expireClosedCheckout`), never waited on. */
  function leaveCheckout() {
    if (!bookingCheckout) return;
    haptic();
    const checkout = bookingCheckout;
    // Clearing it stops the poll and frees Pay straight away.
    setBookingCheckout(null);
    void expireClosedCheckout(checkout);
  }

  // ABA's ✕ (or its own close message) on this booking's checkout ends it.
  // `close()` from our side — the poll settling — never fires this.
  // Phones too since the "Choose way to pay" page went (2026-11-12).
  const onPopupClosed = abaPopup.onClosed;
  useEffect(
    () =>
      onPopupClosed((tranId) => {
        if (tranId !== bookingCheckout?.tranId) return;
        leaveCheckout();
      }),
    // leaveCheckout is redefined each render; re-subscribing is cheap and
    // keeps the listener on the current checkout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onPopupClosed, bookingCheckout],
  );

  async function confirmBooking() {
    const selection = selectionBody();
    if (!selection) return;
    // The picked courts, joined — the receipt's title and line item.
    const courtCodes = pickedCourts.map((c) => c.code).join(", ");
    // Each court with its price — the receipt lists them one per row.
    const receiptCourtLines = courtLines.map(({ code, amount }) => ({
      code,
      amount,
    }));
    // A short balance is caught here, on Pay (2026-10-07) — picking Credit
    // itself no longer warns. Shown under the Credit row, not as a toast,
    // and scrolled into view: the fixed Pay bar can sit far below it.
    if (payWith === "credits" && !creditCovers) {
      haptic("medium");
      setCreditShortShown(true);
      requestAnimationFrame(() =>
        creditShortRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        }),
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      // The server owns the numbers: it applies the promo, then the
      // customer's credits, then prices whatever remains against the bank —
      // and `res.payment` being present (not any arithmetic here) is what
      // says a bank remainder is owed.
      type BookingResponse = {
        booking: { id: string; no: string };
        /** One per court, in court order (2026-12-04). */
        bookings: { id: string; no: string; courtCode: string }[];
        payment?: {
          tranId: string;
          expiresAt: string;
          deeplink?: string | null;
        };
        breakdown: {
          total: number;
          discount: number;
          creditApplied: number;
          bankDue: number;
        };
      };
      // The add-on lines as sent — what the receipt lists, whichever way
      // this booking settles.
      const receiptAddOns = addOnLines.map(({ name, quantity, amount, hours }) => ({
        name,
        quantity,
        amount,
        hours,
      }));
      const request = {
        ...selection,
        ...(appliedPromo ? { redeemCode: appliedPromo.code } : {}),
        // Phones ask for ABA's app link, desktop for its popup (2026-11-10).
        paymentOption: paymentOptionFor(abaPopup.phone),
        ...(activePayWith ? { payWith: activePayWith } : {}),
        ...(customerNote.trim() ? { customerNote: customerNote.trim() } : {}),
      };
      // iPhone (2026-11-12): the loading shows, then the ABA app opens from
      // this Pay tap — iOS drops it after a normal await. See
      // customerPostInTap.
      let appOpened = false;
      const res = abaPopup.ios
        ? await customerPostInTap<BookingResponse>(
            "/api/customer/bookings",
            request,
            (r) => {
              const link = r.payment?.deeplink;
              if (!isAbaDeeplink(link)) return;
              try {
                appOpened = openAbaApp(link);
              } catch {
                // Refused — ABA's QR sheet is the way to pay.
              }
            },
          )
        : await customerPost<BookingResponse>("/api/customer/bookings", request);

      // "GSC-0939, GSC-0940" — every booking of the checkout.
      const bookingNos = res.bookings.map((b) => b.no).join(", ");

      if (res.payment) {
        // Phones: AbaHandoff below tries the ABA app (unless iPhone's Pay
        // already did) and opens the QR sheet (2026-11-12). No usable link
        // back — PayWay didn't send one — and the phone falls back to ABA's
        // popup.
        const deeplink =
          abaPopup.phone && isAbaDeeplink(res.payment.deeplink)
            ? res.payment.deeplink
            : null;
        setBookingCheckout({
          tranId: res.payment.tranId,
          deeplink,
          appOpened,
          amount: res.breakdown.bankDue,
          bookingNo: bookingNos,
          court: courtCodes,
          courtLines: receiptCourtLines,
          creditApplied: res.breakdown.creditApplied,
          promoCode: appliedPromo?.code ?? null,
          discount: res.breakdown.discount,
          addOns: receiptAddOns,
          expiresAtMs: new Date(res.payment.expiresAt).getTime(),
        });
        // Otherwise ABA's checkout popup, right here in the Mini App — a modal
        // on Telegram Desktop/Web (and ABA's bottom sheet on a phone that got
        // no deeplink). Not a Telegram call, so running after the `await` is
        // fine. With a deeplink, AbaHandoff does both. The poll above keeps
        // running underneath and flips this screen to the receipt the moment
        // ABA confirms. (Outside Telegram this falls back to opening the
        // checkout in a new tab — see useAbaPopupCheckout.)
        if (!deeplink) abaPopup.open(res.payment.tranId);
        return;
      }

      // No bank remainder — credits covered it all, and the booking is
      // already confirmed.
      setReceipt({
        bookingNo: bookingNos,
        court: courtCodes,
        courtLines: receiptCourtLines,
        total: res.breakdown.total,
        paidVia: "credits",
        // The whole total — shown on the receipt as the Credits row.
        creditApplied: res.breakdown.creditApplied,
        promoCode: appliedPromo?.code ?? null,
        discount: res.breakdown.discount,
        addOns: receiptAddOns,
      });
      setStep("booked");
      track("Booking Confirmed");
      globalMutate("/api/customer/bookings");
      globalMutate("/api/customer/me");
    } catch (e) {
      // 409: a court can't be booked at that time any more — taken since it
      // was picked (another customer, or staff at the counter) or put under
      // maintenance (2026-12-04). Back to the time step with the time
      // cleared and the server's message ("Badminton 2 was just taken —
      // pick another time.") in the error banner; the promo stays applied,
      // since it isn't the problem. Availability is re-read so the time step
      // shows what is really free on every picked court.
      if (e instanceof CustomerFetchError && e.status === 409) {
        haptic("medium");
        setStep("time");
        setStartTime(null);
        setError(messageFromError(e, "book.errors.courtTaken"));
        globalMutate(
          (key) =>
            typeof key === "string" &&
            key.startsWith("/api/customer/availability"),
        );
        return;
      }
      // A promo rejected at confirm time (its last use taken since APPLY) comes
      // back here — drop it so the customer sees the real price rather than a
      // discount the server just refused.
      if (appliedPromo) removePromo();
      setError(messageFromError(e, "book.errors.createFailed"));
    } finally {
      setSubmitting(false);
    }
  }

  function bookAnother() {
    setStep("court");
    setStartTime(null);
    setCourtIds([]);
    setBookingCheckout(null);
    setReceipt(null);
    setCreditedInfo(null);
    setError(null);
    setPromo(null);
    setPromoInput("");
    setPromoError(null);
    setPayWith("khqr");
    setAddOnPicks({});
    setCustomerNote("");
  }

  // Every visit starts on the "court" step, so that is the shape to show.
  if (!me || !venue)
    return <BookCourtStepSkeleton onBack={() => router.push("/")} />;

  // How this booking is paid, from the customer's pick: credit covers all of
  // it or none of it (`splitForPayWith`, the server's own rule). Display only —
  // the server re-reads the balance inside the booking transaction and its
  // numbers win; see the breakdown handling in confirmBooking.
  const creditBalance = me.customer.creditBalance;
  const creditCovers =
    splitForPayWith(payable, creditBalance, "credits") !== null;
  // The pick that can actually pay — what the figures and the request use. A
  // Credit pick that doesn't cover stays selected on screen (2026-10-07), but
  // prices as KHQR here and is refused by Pay (confirmBooking).
  const activePayWith = payWith === "credits" && !creditCovers ? null : payWith;
  // Unpicked shows the KHQR figures: nothing taken from credit, full total.
  const { creditApplied, bankDue } = splitForPayWith(
    payable,
    creditBalance,
    activePayWith ?? "khqr",
  )!;

  // Any method can be picked, short balance or not (2026-10-07); the
  // balance is checked when Pay is pressed.
  function pickPayWith(method: PayWith) {
    haptic();
    setPayWith(method);
    setCreditShortShown(false);
  }
  // The bold row of the summary card: what is actually due now, and what to
  // call it. See `paymentTotalRow` above for why it is not the gross total.
  const totalRow = paymentTotalRow(bankDue, payable);
  // A picked court that has since vanished from the availability data SWR
  // keeps revalidating, or whose session is no longer free there. `courtIds`
  // survives; the figures and the request would quietly describe less than
  // was picked. Surfaced rather than silent.
  //
  // With the payment step no longer refreshing on its own (see the
  // availability fetch), this only turns on after something the customer
  // did, e.g. the re-read after they closed a KHQR sheet. Pay refused with a
  // 409 goes back to the time step instead (confirmBooking).
  const courtGone =
    courtIds.length > 0 &&
    (pickedCourts.length < courtIds.length ||
      !startTime ||
      !freeStartMarks(pickedCourts, duration).has(startTime));

  if (step === "booked" && receipt) {
    // `receipt.total` is what left the customer's pocket on this path: the
    // bank half for ABA (credits are shown as their own row), the whole
    // discounted price for credits. The line item and the subtotal want the
    // full price: before the split, and before the promo.
    const receiptIsSplit =
      receipt.paidVia === "aba" && receipt.creditApplied > 0;
    const receiptNet =
      Math.round(
        (receipt.total + (receiptIsSplit ? receipt.creditApplied : 0)) * 100,
      ) / 100;
    // Fall back to "—" if the wizard state is gone.
    const receiptTag =
      pickedCourts[0]?.sport?.name ?? pickedCourts[0]?.courtType.name ?? null;
    const receiptDate = date ? ticketDate(date, lang) : "—";
    const receiptTime = startTime
      ? `${hhmmTo12Hour(startTime)} - ${hhmmTo12Hour(minutesToHHMM(hhmmToMinutes(startTime) + duration))}`
      : "—";
    return (
      <div className="flex min-h-screen flex-col justify-center pt-10 pb-28">
        <BookingTicket
          branch={branchName}
          court={receipt.court}
          tag={receiptTag}
          date={receiptDate}
          time={receiptTime}
          duration={formatDurationHours(duration, lang)}
          // The court's full price; the promo and credits are their own rows.
          // One row per court with its own price (2026-12-14); the length is
          // the Duration row (2026-11-21).
          lineItems={receipt.courtLines.map((line) => ({
            label: line.code,
            value: (
              <span className="font-bold text-[#16151F]">
                {formatCurrency(line.amount)}
              </span>
            ),
          }))}
          bookingNo={receipt.bookingNo}
          footer={paidWithLabel(
            receipt.paidVia === "credits"
              ? ["credits"]
              : receipt.creditApplied > 0
                ? ["credits", "khqr"]
                : ["khqr"],
            lang,
          )}
          roomy
        >
          {receipt.addOns.map((line) => (
            <TicketRow
              key={line.name}
              label={t("book.addOns.summaryLine", {
                name: line.name,
                qty: line.quantity,
              })}
              value={formatCurrency(line.amount)}
            />
          ))}
          {/* Gated on the amount, not on the code: a code that somehow took
              nothing off is not worth a row. */}
          {receipt.discount > 0 ? (
            <TicketRow
              label={
                receipt.promoCode
                  ? t("book.receipt.promoWithCode", { code: receipt.promoCode })
                  : t("book.receipt.promo")
              }
              value={`−${formatCurrency(receipt.discount)}`}
            />
          ) : null}
          {/* Same rows as the booking detail ticket: Total — the price after
              promo, never less credit. No Subtotal (the line item above
              carries the court's price) and no Credit row (2026-10-14): how
              it was paid is the footer. */}
          <TicketRow
            label={t("book.receipt.total")}
            value={formatCurrency(receiptNet)}
            total
            // Only under a Promo or add-on row — straight under the line
            // item, whose own bottom rule is already there, it drew a double
            // line.
            divided={receipt.discount > 0 || receipt.addOns.length > 0}
          />
        </BookingTicket>

        <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
          <button
            onClick={() => router.push("/")}
            className="brand-gradient-bg min-h-11 w-full rounded-2xl text-[12.5px] font-bold uppercase tracking-wide text-white"
          >
            {t("book.receipt.home")}
          </button>
        </div>
      </div>
    );
  }

  // C2: the other outcome a "confirmed" booking payment can resolve to — the
  // customer was credited instead of booked. Deliberately styled close to the
  // "booked" receipt above (same icon treatment, same headline/copy pattern,
  // same summary-card component) but with different content — and, per the
  // fix, no booking id or court code anywhere on it, since there is no
  // booking to show. The words come from `creditedScreenCopy`, which is
  // pinned by tests, so neither case can drift into asserting the other's
  // cause.
  if (step === "credited" && creditedInfo) {
    const credited = creditedScreenCopy(creditedInfo.reason);
    return (
      <div className="flex min-h-screen flex-col justify-center py-10">
        <div className="flex flex-col items-center px-5 text-center">
          <div className="brand-gradient-bg card-shadow-lg flex h-14 w-14 items-center justify-center rounded-full">
            <Coins className="h-7 w-7 text-white" />
          </div>
          <h1 className="font-headline mt-5 inline-block -skew-x-3 text-[26px] leading-none uppercase text-[#16151F]">
            <HeadingText heading={heading("book.credited.heading")} />
          </h1>
          <p className="mt-2 text-[13px] text-[#6B685F]">{t(credited.body)}</p>
        </div>

        <div className="card-shadow mx-5 mt-6 space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
          <SummaryRow
            label={t("book.credited.creditedToBalance")}
            value={formatCurrency(creditedInfo.amount)}
          />
          {credited.detail ? (
            <SummaryRow
              label={t(credited.detail.label)}
              value={t(credited.detail.value)}
            />
          ) : null}
        </div>

        <div className="mt-6 px-5 pb-4">
          <button
            onClick={bookAnother}
            className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase text-white"
          >
            {t("book.credited.bookAgain")}
          </button>
        </div>
      </div>
    );
  }

  // No "Confirming your payment" screen (2026-10-07): Pay opens ABA's popup
  // over this summary, the poll above turns it into the receipt, and closing
  // the popup expires the booking (leaveCheckout).
  return (
    <div>
      {/* Phones, after Pay (2026-11-12): straight to the ABA app + QR sheet
       *  over this summary — no "Choose way to pay" page. */}
      {bookingCheckout?.deeplink ? (
        <AbaHandoff
          deeplink={bookingCheckout.deeplink}
          appOpened={bookingCheckout.appOpened}
          onShowQr={() => abaPopup.open(bookingCheckout.tranId)}
          // Back from ABA: check now; it shows its loading meanwhile.
          onReturned={() => checkNowRef.current?.() ?? Promise.resolve()}
        />
      ) : null}
      <ScreenHeader
        // Step 1 has no big heading (2026-12-04), just its step line.
        heading={
          step === "time"
            ? heading("book.time.heading")
            : step === "add-ons"
              ? heading("book.addOnsHeading")
              : step === "payment"
                ? heading("book.summaryHeading")
                : undefined
        }
        // The Add-ons step only exists when the branch offers add-ons
        // (2026-11-20): 4 steps then, 3 otherwise.
        step={t("book.duration.step", {
          n:
            step === "court"
              ? 1
              : step === "time"
                ? 2
                : step === "add-ons"
                  ? 3
                  : hasAddOns
                    ? 4
                    : 3,
          total: hasAddOns ? 4 : 3,
        })}
        // Step 2 only. On payment the summary card below states the day,
        // time and branch itself, so the eyebrow would be the same facts
        // twice on one screen — and the card is the copy that counts, since
        // it is what the customer checks before paying.
        eyebrow={step === "time" ? contextLine : undefined}
        onBack={
          step === "court"
            ? () => router.push("/")
            : () =>
                setStep(
                  step === "time"
                    ? "court"
                    : step === "payment" && hasAddOns
                      ? "add-ons"
                      : "time",
                )
        }
      />

      {step === "court" ? (
        <>
          <section className="px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              {t("book.court.courtType")}
            </p>
            {!availability ? (
              <CourtTypeSkeleton />
            ) : (
              // Two per row, the name free to wrap (2026-11-02): one row of
              // flex-1 chips squeezed longer names like "Pickleball -
              // Standard" onto three lines.
              <div className="grid grid-cols-2 gap-2">
                {courtTypes.map((type) => {
                  return (
                    <button
                      key={type.id}
                      onClick={() => pickCourtType(type.id)}
                      className={`flex min-h-11 items-center gap-2.5 rounded-2xl border px-3 py-2 text-left text-[12.5px] leading-tight font-bold uppercase ${
                        activeCourtTypeId === type.id
                          ? "border-brand-blue bg-brand-blue text-white"
                          : "card-shadow border-[#E1DDD3] bg-white text-[#16151F]"
                      }`}
                    >
                      <span className="shrink-0">
                        <CourtTypeIcon name={type.name} />
                      </span>
                      <span className="min-w-0 break-words">{type.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="mt-4 px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              {t("book.court.pickDate")}
            </p>
            {/* Each card on its own layer (2026-10-05): iOS WebKit left the old
              blue paint on part of a card after the selection moved off it. */}
            {/* `today` is read on the client, so the strip is empty for the
              first render. */}
            {days.length === 0 ? <DateStripSkeleton /> : null}
            <div className="flex gap-2 overflow-x-auto pb-1">
              {days.map((day) => {
                const parsed = new Date(`${day}T00:00:00`);
                const isActive = day === date;
                return (
                  <button
                    key={day}
                    onClick={() => pickDate(day)}
                    className={`w-14 shrink-0 transform-gpu rounded-2xl border py-2 text-center ${
                      isActive
                        ? "border-brand-blue bg-brand-blue text-white"
                        : "card-shadow border-[#E1DDD3] bg-white"
                    }`}
                  >
                    <span className="block text-[10.5px] uppercase opacity-70">
                      {weekdayShort(day)}
                    </span>
                    <span
                      className="block text-[17px]"
                      style={{ fontFamily: "var(--font-display)" }}
                    >
                      {parsed.getDate()}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="mt-4 px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              {t("book.duration.select")}
            </p>
            <div className="card-shadow flex items-center justify-between gap-3 rounded-2xl border border-[#E1DDD3] bg-white p-2">
              <button
                type="button"
                onClick={() => stepDuration(-30)}
                disabled={!canDecreaseDuration}
                aria-label={t("book.duration.decrease")}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#E1DDD3] bg-[#F6F4EF] text-[20px] font-bold text-[#16151F] disabled:opacity-40"
              >
                −
              </button>
              <div className="min-w-24 text-center">
                <span className="font-headline block text-[22px] leading-tight">
                  {formatDuration(duration, lang)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => stepDuration(30)}
                disabled={!canIncreaseDuration}
                aria-label={t("book.duration.increase")}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-blue text-[20px] font-bold text-white disabled:opacity-40"
              >
                +
              </button>
            </div>
          </section>

          <section className="mt-5 px-5">
            <div className="flex items-baseline justify-between">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
                {t("book.court.chooseCourts")}
              </p>
              <p className="text-[11.5px] font-bold text-brand-blue">
                {t("book.court.selected", { n: pickedCourts.length })}
              </p>
            </div>
            {/* Without this, a missing availability response would read as
              "no courts" rather than "still loading". */}
            {!availability ? (
              <CourtListSkeleton />
            ) : (
              // Every active court of the type, two per row (2026-12-04). No
              // time yet, so none is greyed for being booked — step 2 only
              // offers times free on every picked court.
              <div className="mt-2 grid grid-cols-2 gap-2">
                {courts.map((court) => {
                  const isSelected = courtIds.includes(court.id);
                  return (
                    <button
                      key={court.id}
                      onClick={() => toggleCourt(court.id)}
                      aria-pressed={isSelected}
                      className={`card-shadow flex w-full items-start justify-between gap-2 rounded-2xl border bg-white p-3 text-left ${
                        isSelected
                          ? "border-brand-blue bg-[#F3F5FF]"
                          : "border-[#E1DDD3]"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold break-words text-[#16151F]">
                          {court.code}
                        </p>
                      </div>
                      <CheckBox selected={isSelected} />
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Reserves the space the fixed bar below occupies. */}
          <div className="h-24" />

          <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
            <button
              onClick={() => {
                // Only the courts on screen go on: a picked court gone since
                // (`courtGone` on the summary) is dropped here, which is the
                // way back to Pay after one disappears.
                setCourtIds(pickedCourtIds(courts, courtIds));
                setStep("time");
              }}
              disabled={
                !date || !activeCourtTypeId || pickedCourts.length === 0
              }
              className="brand-gradient-bg min-h-11 w-full rounded-2xl text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              {pickedCourts.length >= 2
                ? t("book.court.continueCourts", { n: pickedCourts.length })
                : t("book.court.continue")}
            </button>
          </div>
        </>
      ) : null}

      {/* Step 2 (2026-12-04): a start time free on every picked court for
       *  the whole session. */}
      {step === "time" ? (
        <>
          {/* The picked courts — a tap goes back to step 1 to change them. */}
          <section className="flex flex-wrap gap-2 px-5">
            {pickedCourts.map((court) => (
              <button
                key={court.id}
                onClick={() => setStep("court")}
                className="card-shadow flex min-h-9 items-center gap-1.5 rounded-full border border-[#E1DDD3] bg-white px-3 text-[11.5px] font-bold text-[#16151F]"
              >
                <CourtTypeIcon name={court.courtType.name} size={16} />
                {court.code}
              </button>
            ))}
          </section>

          {error ? (
            <p className="mx-5 mt-3 rounded-2xl bg-danger-bg px-4 py-3 text-[12.5px] text-danger-text">
              {messageText(error, lang, t)}
            </p>
          ) : null}

          <section className="mt-4 px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              {t("book.court.chooseTime")}
            </p>
            {!date || !activeCourtTypeId || !availability ? (
              <TimeGridSkeleton />
            ) : availableMarks.size === 0 ? (
              <p className="text-[12.5px] text-[#6B685F]">
                {pickedCourts.length === 1
                  ? t("book.time.noneFreeOne")
                  : t("book.time.noneFree", { n: pickedCourts.length })}
              </p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  {allHourBlocks.map((block) => {
                    const isActive = selectedBlock === block;
                    const isAvailable = availableMarks.has(block);
                    // This hour's price for one court (lowest across the
                    // picked courts), moved here from the court cards.
                    const rate = lowestHourlyRate(
                      pickedCourts.map((c) => ({
                        ...c,
                        hours: c.hours.filter(
                          (h) => floorToHour(h.hour) === block,
                        ),
                      })),
                    );
                    return (
                      <button
                        key={block}
                        onClick={() => pickHourBlock(block)}
                        disabled={!isAvailable}
                        className={`flex min-h-11 flex-col items-center justify-center rounded-2xl border py-1.5 text-[12.5px] font-bold ${
                          isActive
                            ? "border-brand-blue bg-brand-blue text-white"
                            : isAvailable
                              ? "card-shadow border-[#E1DDD3] bg-white text-[#16151F]"
                              : "border-[#E1DDD3] bg-white text-[#C9C6BD]"
                        }`}
                      >
                        {hhmmTo12Hour(block)}
                        {rate != null ? (
                          <span
                            className={`text-[10.5px] font-normal ${
                              isActive
                                ? "text-white/80"
                                : isAvailable
                                  ? "text-[#6B685F]"
                                  : "text-[#C9C6BD]"
                            }`}
                          >
                            {formatCurrency(rate)}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-[11.5px] text-[#8A8598]">
                  {t("book.time.allCourtsHint", {
                    duration: formatDuration(duration, lang),
                  })}
                </p>
              </>
            )}
          </section>

          {subOptions.length > 1 ? (
            <section ref={startTimeSectionRef} className="mt-4 px-5">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
                {t("book.court.startTime")}
              </p>
              <div className="flex gap-2">
                {subOptions.map((mark) => (
                  <button
                    key={mark}
                    onClick={() => {
                      haptic();
                      pickStartTime(mark);
                    }}
                    className={`min-h-11 flex-1 rounded-2xl border text-[12.5px] font-bold ${
                      startTime === mark
                        ? "border-brand-blue bg-brand-blue text-white"
                        : "card-shadow border-[#E1DDD3] bg-white text-[#16151F]"
                    }`}
                  >
                    {hhmmTo12Hour(mark)}
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {/* The session and its price on every picked court (2026-12-04). */}
          {startTime ? (
            <p className="mt-2 px-5 text-[11.5px] text-[#8A8598]">
              {t(
                pickedCourts.length >= 3
                  ? "book.time.endsOnAll"
                  : pickedCourts.length === 2
                    ? "book.time.endsOnBoth"
                    : "book.time.endsOne",
                {
                  start: hhmmTo12Hour(startTime),
                  end: hhmmTo12Hour(
                    minutesToHHMM(hhmmToMinutes(startTime) + duration),
                  ),
                  n: pickedCourts.length,
                  amount: formatCurrency(total),
                },
              )}
            </p>
          ) : null}

          {/* Reserves the space the fixed bar below occupies. */}
          <div className="h-24" />

          <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
            <button
              onClick={() => {
                // Same as the court step: a court gone since it was picked
                // (put under maintenance — the 409 that sent the customer
                // back here) is dropped, so the summary doesn't block Pay.
                setCourtIds(pickedCourtIds(courts, courtIds));
                setStep(hasAddOns ? "add-ons" : "payment");
              }}
              disabled={!startTime || !availableMarks.has(startTime)}
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              {hasAddOns
                ? t("book.court.continue")
                : t("book.duration.continueToPayment")}
            </button>
          </div>
        </>
      ) : null}

      {/* Add-ons step (2026-11-20): the list scrolls; the fixed footer
       *  repeats the booking (branch, slot, duration, one row per court),
       *  then each picked add-on (no total, 2026-11-20). */}
      {step === "add-ons" ? (
        <>
          <section className="px-5">
            <AddOnsList
              addOns={branchAddOns}
              picks={addOnPicks}
              onChange={setAddOnPicks}
            />
          </section>

          {/* Reserves the space the fixed footer below occupies. */}
          <div style={{ height: addOnsFooterHeight + 16 }} />

          <div
            ref={(el) => {
              if (!el) return;
              const observer = new ResizeObserver(() =>
                setAddOnsFooterHeight(el.offsetHeight),
              );
              observer.observe(el);
              return () => observer.disconnect();
            }}
            className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm"
          >
            <div className="mb-3 space-y-1.5">
              <SummaryRow label={t("book.summary.branch")} value={branchName} />
              {whenLine ? (
                <SummaryRow
                  label={t("book.summary.dateTime")}
                  value={whenLine}
                />
              ) : null}
              {whenLine ? (
                <SummaryRow
                  label={t("book.summary.duration")}
                  value={durationText}
                />
              ) : null}
              {courtLines.map((line) => (
                <SummaryRow
                  key={line.id}
                  label={line.code}
                  value={formatCurrency(line.amount)}
                />
              ))}
              {addOnLines.map((line) => (
                <SummaryRow
                  key={line.id}
                  label={t("book.addOns.summaryLine", {
                    name: line.name,
                    qty: line.quantity,
                  })}
                  value={formatCurrency(line.amount)}
                />
              ))}
            </div>
            <button
              onClick={() => {
                haptic();
                setStep("payment");
              }}
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white"
            >
              {t("book.duration.continueToPayment")}
            </button>
          </div>
        </>
      ) : null}

      {step === "payment" ? (
        <>
          <section className="px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              {t("common.promoCode")}
            </p>
            <div className="flex gap-2" ref={promoFieldRef}>
              <input
                value={promoInput}
                onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !appliedPromo) applyPromo();
                }}
                onFocus={revealPromoField}
                onBlur={() => setPromoFocused(false)}
                readOnly={!!appliedPromo}
                placeholder={t("book.summary.enterCode")}
                aria-label={t("common.promoCode")}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                className={`card-shadow min-h-11 flex-1 scroll-mb-28 rounded-2xl border px-4 text-[13px] font-bold tracking-wide text-[#16151F] placeholder:font-normal placeholder:tracking-normal placeholder:text-[#8A8598] focus:outline-none ${
                  appliedPromo
                    ? "border-brand-blue bg-[#F3F5FF]"
                    : "border-[#E1DDD3] bg-white"
                }`}
              />
              <button
                onClick={appliedPromo ? removePromo : applyPromo}
                disabled={
                  applyingPromo || (!appliedPromo && !promoInput.trim())
                }
                className={`card-shadow min-h-11 shrink-0 rounded-2xl border border-[#E1DDD3] bg-white px-5 text-[12.5px] font-bold uppercase tracking-wide disabled:opacity-50 ${
                  appliedPromo ? "text-danger-text" : "text-[#16151F]"
                }`}
              >
                {applyingPromo
                  ? "…"
                  : appliedPromo
                    ? t("book.summary.remove")
                    : t("book.summary.apply")}
              </button>
            </div>
            {promoError ? (
              <p className="mt-2 rounded-2xl bg-danger-bg px-4 py-2.5 text-[12px] text-danger-text">
                {messageText(promoError, lang, t)}
              </p>
            ) : null}
          </section>

          <PaymentMethodCard
            payWith={payWith}
            onPick={pickPayWith}
            creditBalance={creditBalance}
            showShort={creditShortShown && !creditCovers}
            shortRef={creditShortRef}
          />

          <section className="mt-5 px-5">
            <div className="card-shadow space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
              {/* Branch first, above the money. It used to sit between the
               *  split and the total, which broke the one thing the card has
               *  to do: read as a single uninterrupted arithmetic — court fee,
               *  less promo, less credits, equals what you pay now. */}
              <SummaryRow label={t("book.summary.branch")} value={branchName} />
              {whenLine ? (
                <SummaryRow
                  label={t("book.summary.dateTime")}
                  value={whenLine}
                />
              ) : null}
              {whenLine ? (
                <SummaryRow
                  label={t("book.summary.duration")}
                  value={durationText}
                />
              ) : null}
              {courtLines.map((line) => (
                <SummaryRow
                  key={line.id}
                  label={line.code}
                  value={formatCurrency(line.amount)}
                />
              ))}
              {/* One row per add-on, right under the courts — the priced
               *  items stay together (2026-11-18). "Name (x1)", no hours
               *  (2026-11-20). */}
              {addOnLines.map((line) => (
                <SummaryRow
                  key={line.id}
                  label={t("book.addOns.summaryLine", {
                    name: line.name,
                    qty: line.quantity,
                  })}
                  value={formatCurrency(line.amount)}
                />
              ))}
              {/* Always shown, "—" until a code is applied — the reference keeps
               *  the line in place so the total's makeup doesn't shift around. */}
              <SummaryRow
                label={
                  appliedPromo
                    ? t("book.summary.promoCodeWithCode", {
                        // The coupon's name, not its code (2026-12-15).
                        code: appliedPromo.name,
                      })
                    : t("common.promoCode")
                }
                value={discount > 0 ? `−${formatCurrency(discount)}` : "—"}
              />
              {/* Just the amount paid by credit (2026-10-14) — no
               *  strikethrough, no "credits left" balance behind it.
               *
               *  Always shown (2026-10-05), "—" until Credit is picked —
               *  same as the Promo code row, so the card doesn't change shape
               *  when the customer switches payment method. */}
              {creditApplied > 0 ? (
                <SummaryRow
                  label={t("common.credit")}
                  value={formatCurrency(creditApplied)}
                />
              ) : (
                <SummaryRow label={t("common.credit")} value="—" />
              )}
              {/* The bold row IS the bank half when there is one — per the
               *  spec, and because a gross "Total" sitting under a −$15.00
               *  credits line reads as though the credits were never applied.
               *  There is no separate bank line above it: this IS that
               *  line, which is why it is labelled "Total". */}
              <div className="flex items-baseline justify-between border-t border-[#E1DDD3] pt-2.5">
                <span className="text-[13px] font-bold text-[#16151F]">
                  {t(totalRow.label)}
                </span>
                <span
                  className="text-[22px] text-brand-blue tabular-nums"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {formatCurrency(totalRow.amount)}
                </span>
              </div>
            </div>
          </section>

          {/* Customer note (2026-11-20): optional, saved with the booking and
           *  shown back on booking detail. */}
          <section className="mt-5 px-5">
            <label
              htmlFor="customer-note"
              className="mb-2 block text-[11px] font-bold uppercase tracking-wide text-[#6B685F]"
            >
              {t("book.note.label")}
            </label>
            <textarea
              id="customer-note"
              value={customerNote}
              onChange={(e) => setCustomerNote(e.target.value)}
              maxLength={CUSTOMER_NOTE_MAX}
              rows={3}
              placeholder={t("book.note.placeholder")}
              className="card-shadow block w-full scroll-mb-28 resize-none rounded-2xl border border-[#E1DDD3] bg-white px-4 py-3 text-[13px] text-[#16151F] placeholder:text-[#8A8598] focus:outline-none"
            />
            <p className="mt-1 text-right text-[11px] text-[#8A8598] tabular-nums">
              {customerNote.length}/{CUSTOMER_NOTE_MAX}
            </p>
          </section>

          {courtGone ? (
            <p
              role="alert"
              className="mx-5 mt-3 rounded-2xl bg-danger-bg px-4 py-3 text-[12.5px] text-danger-text"
            >
              {t("book.errors.courtTaken")}
            </p>
          ) : null}

          {error ? (
            <p className="mx-5 mt-3 rounded-2xl bg-danger-bg px-4 py-3 text-[12.5px] text-danger-text">
              {messageText(error, lang, t)}
            </p>
          ) : null}

          {/* Reserves the space the fixed bar below occupies, so it never
           *  overlaps the summary card on a short page — and grows while the
           *  promo field has focus, to give `revealPromoField` the scroll range
           *  it needs to lift that field clear of the bar. */}
          <div className={promoFocused ? "h-[60vh]" : "h-24"} />

          <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
            <button
              onClick={confirmBooking}
              // A short balance never disables this — pressing it with
              // Credit picked shows "Not enough credits balance" under the
              // Credit row (2026-10-07).
              //
              // No picked court left is a different thing entirely and does
              // have to disable it. `pickedCourts` is derived from SWR
              // availability data, so a revalidate-on-focus that drops the
              // courts leaves `courtIds` set but `pickedCourts` empty — and
              // `confirmBooking` returns silently in that state. The button
              // looked live, did nothing, and said nothing. The banner above
              // says what happened (`courtGone`).
              //
              // And off until the customer picks how to pay (2026-10-05),
              // and while ABA's popup is open (2026-10-07) — closing it
              // frees this at once.
              disabled={
                submitting ||
                !!bookingCheckout ||
                pickedCourts.length === 0 ||
                courtGone ||
                !payWith
              }
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white tabular-nums disabled:opacity-50"
            >
              {/* Just the verb (2026-10-05) — the amount is the bold Total
               *  row right above. "Processing…" while the booking is made
               *  and ABA's popup is up (2026-10-07). */}
              {submitting || bookingCheckout
                ? t("common.processing")
                : t("common.pay")}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
