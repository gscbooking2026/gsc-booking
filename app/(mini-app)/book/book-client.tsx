"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR, { mutate as globalMutate } from "swr";
import { toast } from "sonner";
import {
  Check,
  ChevronLeft,
  Coins,
  Landmark,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import { ScreenHeader } from "../_components/screen-header";
import { CourtTypeIcon } from "../_components/court-type-icon";
import { TimeLeft, useTimeLeft } from "../_components/time-left";
import { SummaryRow } from "../_components/summary-row";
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
  DurationPriceSkeleton,
  TimeGridSkeleton,
} from "./book-skeletons";
import { ABA_PAYMENT_OPTION } from "../_components/aba-checkout";
import {
  useAbaPopupCheckout,
  type AbaPopupCheckout,
} from "../_components/aba-popup-checkout";
import { useClientToday } from "../_lib/use-client-today";
import { haptic } from "../_lib/telegram";
import { customerFetcher, customerPost } from "../_lib/api";
import {
  POLL_INTERVAL_MS,
  isCheckoutClosed,
  isDefinitivePollFailure,
} from "../_lib/payment-poll";
import { formatCurrency } from "@/lib/format";
import { splitForPayWith, type PayWith } from "@/lib/core/payment-split";
import {
  SESSION_DURATIONS_MINUTES,
  floorToHour,
  formatDurationMinutes,
  halfHoursFromStart,
  hhmmTo12Hour,
  hhmmToMinutes,
  minutesToHHMM,
} from "@/lib/time";
import type {
  AvailabilityResponse,
  AvailableCourt,
  CustomerBranch,
  CustomerProfile,
  VenueSummary,
} from "../_lib/types";

type Step =
  | "court"
  | "duration-courts"
  | "payment"
  | "booked"
  | "credited"
  /** The payment expired and nothing settled within `EXPIRED_GRACE_MS` — the
   *  court is already released. Deliberately distinct from an error: nothing
   *  says the payment failed, because it may still land as credit. */
  | "unconfirmed";

const MIN_DURATION_MINUTES = Math.min(...SESSION_DURATIONS_MINUTES);
const MAX_DURATION_MINUTES = Math.max(...SESSION_DURATIONS_MINUTES);

// The poll pace and the expired-payment grace window live in
// _lib/payment-poll.ts, shared with the modify flow and the top-up confirming
// card; re-exported so their tests stay here.
export {
  EXPIRED_GRACE_MS,
  POLL_INTERVAL_MS,
  hasExhaustedExpiredGrace,
} from "../_lib/payment-poll";

/** An ABA booking-payment checkout in flight — the booking counterpart of
 *  topup-sheet.tsx's `Checkout`. Self-contained on purpose: everything the
 *  confirming screen and the poll need (`tranId`, `amount`, `bookingNo`,
 *  `court`) is captured into this one object at the moment the checkout
 *  starts (or is resumed), so neither has to reach back into wizard state
 *  that a resumed mount may no longer have. Nothing of ABA's is in here any
 *  more — no checkout URL, no QR, no deeplink: the checkout lives outside
 *  this WebView entirely, behind /pay/open?tranId, so a resumed checkout and
 *  a fresh one now carry exactly the same fields and render the same screen. */
type BookingCheckout = {
  tranId: string;
  amount: number;
  bookingNo: string;
  court: string;
  /** The credit half of a split payment, in dollars — 0 when nothing was
   *  applied. Task 5 debits credits at settlement, not at checkout-open time,
   *  so this is display-only: it tells the confirming screen and the receipt
   *  what the credit side of the waterfall was, never what has actually left
   *  the balance yet. A resumed checkout (`resumeBookingPayment`) carries the
   *  real figure too — GET /api/customer/payments/open (Task 8) reads it off
   *  the booking's BookingPaymentAllocation row, the same source of truth
   *  settlePayment itself debits from, so a resumed split payment gets
   *  exactly the same copy and receipt as a fresh one. */
  creditApplied: number;
  /** Carried for the receipt the poll builds when this settles — the ABA path
   *  never returns to `confirmBooking`, so anything the receipt needs has to
   *  be captured here, at checkout-open time, alongside `creditApplied`.
   *  Null/0 on a resumed checkout: `GET /api/customer/payments/open` answers
   *  for the payment, which carries no coupon, so a resumed receipt simply
   *  omits the promo row rather than inventing one. */
  promoCode: string | null;
  discount: number;
  /** Mirrors `resumablePayment.expiresAtMs` — `leaveCheckout` rebuilds the
   *  resume offer out of this object when it can't reach the server, so the
   *  expiry has to survive the round trip or the restored prompt would have
   *  no way to go stale. */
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
): { label: string; amount: number } {
  return { label: "Total", amount: bankDue > 0 ? bankDue : payable };
}

/** Why a booking payment came back as credit — mirrors `CreditedReason` in
 *  lib/core/payments.ts, which is where the value is decided. */
export type CreditedReason = "hold-expired" | "balance-spent" | null;

/**
 * The words on the "you've been credited" screen, per reason.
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
  body: string;
  detail: { label: string; value: string } | null;
} {
  if (reason === "hold-expired") {
    return {
      body: "That hold on the court lapsed before your payment was confirmed, so we released it and credited your account instead.",
      detail: {
        label: "Reason",
        value: "Hold expired before payment confirmed",
      },
    };
  }
  if (reason === "balance-spent") {
    return {
      body: "Your credits went to another booking that finished paying first, so we didn't take them for this one — and the money you paid is back in your balance as credit. This court wasn't booked.",
      detail: {
        label: "Your credits",
        value: "Not taken — still in your balance",
      },
    };
  }
  return {
    body: "We couldn't put this payment towards that booking, so we credited your account instead. This court wasn't booked.",
    detail: null,
  };
}

/** Round 7's radio-dot selection control (docs/DESIGN.md → Booking flow),
 *  reused by both court and payment-method selection. */
function RadioDot({ selected }: { selected: boolean }) {
  return (
    <span
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
        selected ? "border-brand-blue bg-brand-blue" : "border-[#E1DDD3]"
      }`}
    >
      {selected ? <span className="h-2 w-2 rounded-full bg-white" /> : null}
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

/**
 * The booking wizard, in the 3-step structure docs/DESIGN.md's Customer
 * Design System locks in: Book a Court → Duration & Courts → Payment Method,
 * then Booked. Reads real data from /api/customer/* and submits through
 * POST /api/customer/bookings — one court per booking (the real API doesn't
 * support multi-court). Payment is a server-owned waterfall (promo, then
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

function BookWizard({ abaPopup }: { abaPopup: AbaPopupCheckout }) {
  const router = useRouter();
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
  const [courtId, setCourtId] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The ABA checkout in flight, if any — see the `BookingCheckout` type.
  // Non-null only while the confirming screen is actually showing: set right
  // after `confirmBooking()` starts one, or after the customer taps
  // "Continue" on the resume prompt below (`resumeBookingPayment`). Setting
  // this back to null (the dismiss control on the confirming screen, or the
  // poll settling) also stops the poll effect below, which is keyed on it.
  const [bookingCheckout, setBookingCheckout] =
    useState<BookingCheckout | null>(null);
  // C3: a booking payment the server reports as open, offered as a dismissible
  // prompt on the normal wizard screens rather than forcing the confirming
  // screen on every mount (the C3 fix — see the resume effect below). Set by
  // the resume effect on mount and by the confirming screen's dismiss
  // control (so "Continue" reappears after leaving); cleared once the
  // customer actually resumes it or the payment resolves.
  const [resumablePayment, setResumablePayment] = useState<{
    tranId: string;
    amount: number;
    bookingNo: string;
    /** When the checkout this offer points at stops being payable, in epoch
     *  ms — or null when the server had no expiry to give. The server already
     *  refuses to hand back a payment past its expiry, but this prompt then
     *  sits on the wizard for as long as the customer stays there, and a
     *  lifetime of minutes lapses easily in that time. Null means "no expiry
     *  known", which keeps the offer rather than hiding it: the server
     *  vouched for the row by returning it at all. */
    expiresAtMs: number | null;
    // The credit half of the original split, straight from the resume
    // lookup's own BookingPaymentAllocation read (Task 8) — 0 for a booking
    // that never split. This is real, not a placeholder: unlike
    // `BookingCheckout.creditApplied`'s doc comment used to say, the server
    // now answers this for a resumed payment too, so `resumeBookingPayment`
    // below carries it straight through instead of guessing.
    creditApplied: number;
  } | null>(null);
  // Captured when the checkout closes, because the screen it drives
  // outlives `bookingCheckout` — which is cleared at the same moment — and
  // still has to show the customer their reference.
  const [unconfirmedInfo, setUnconfirmedInfo] = useState<{
    bookingNo: string;
    tranId: string;
    amount: number;
  } | null>(null);
  // Guards the resume lookup to exactly one attempt per mount, mirroring
  // topup-sheet.tsx's `resumeAttemptedRef` — this component isn't a sheet
  // that opens and closes, so "once per mount" is the whole guard needed.
  const resumeAttemptedRef = useRef(false);

  // The customer's pick on the payment step (2026-10-05). Starts unpicked —
  // Pay stays off until they choose.
  const [payWith, setPayWith] = useState<PayWith | null>(null);
  // Set when Pay is pressed with Credit picked and a balance that can't
  // cover it (2026-10-07): shows the message under the Credit row, cleared by
  // the next pick.
  const [creditShortShown, setCreditShortShown] = useState(false);
  const creditShortRef = useRef<HTMLParagraphElement>(null);

  const [promoInput, setPromoInput] = useState("");
  const [applyingPromo, setApplyingPromo] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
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
    discount: number;
    creditApplied: number;
    bankDue: number;
    key: string;
  } | null>(null);

  // Each step is a full-page view — jump back to the top on every step
  // change (Continue, back, or reaching the receipt) so the user doesn't
  // land mid-scroll on the new screen. The processing screen below is a
  // fourth full-page view that shares the "payment" step, so it needs the
  // same treatment when `submitting` flips.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [step, submitting]);
  const [receipt, setReceipt] = useState<{
    bookingNo: string;
    court: string;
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

  // Resume-on-mount: the server, not this component's state, is the source of
  // truth for "do I have an unsettled booking payment?" The mobile checkout
  // path hands off to the ABA app via `window.location.assign`, which
  // navigates away from the Mini App entirely — when the customer comes back,
  // this component may well have remounted clean, and `bookingCheckout`
  // (never persisted anywhere else) is gone. Without this, nothing would ever
  // poll that payment again: the push-back webhook's hash order is still
  // unverified against real ABA traffic, so it cannot be assumed to be the
  // sole remaining path.
  //
  // C3: unlike topup-sheet.tsx's resume (gated on the sheet being opened,
  // never on mount alone), this component IS what mounts every time the
  // customer opens /book — so unconditionally forcing the confirming screen
  // here, as this used to do, hijacked every visit into a screen polling a
  // payment the customer may not even remember starting, with no way out
  // (the confirming screen had no header/back/dismiss). A payment stuck
  // `pending` forever (e.g. the Payment row was written but `createTransaction`
  // never reached ABA — a gateway blip) turned that into a permanent lockout.
  // This is now an offer, not a takeover: it only sets `resumablePayment`, a
  // dismissible prompt rendered on the normal wizard screens below
  // (`resumeBookingPayment` is what the customer tapping "Continue" calls).
  // The lookup itself is also bounded to recent payments server-side
  // (`RESUMABLE_BOOKING_PAYMENT_MAX_AGE_MINUTES`, lib/core/payments.ts), so a
  // very old stuck payment is never offered at all.

  useEffect(() => {
    if (resumeAttemptedRef.current) return;
    resumeAttemptedRef.current = true;

    let cancelled = false;
    (async () => {
      try {
        const res = await customerFetcher<{
          bookingPayment: {
            tranId: string;
            amount: number;
            bookingId: string | null;
            bookingNo: string | null;
            creditApplied: number;
            expiresAt: string | null;
          } | null;
        }>("/api/customer/payments/open");
        if (!cancelled && res.bookingPayment) {
          setResumablePayment({
            tranId: res.bookingPayment.tranId,
            amount: res.bookingPayment.amount,
            bookingNo: res.bookingPayment.bookingNo ?? "—",
            creditApplied: res.bookingPayment.creditApplied,
            expiresAtMs: res.bookingPayment.expiresAt
              ? new Date(res.bookingPayment.expiresAt).getTime()
              : null,
          });
        }
      } catch {
        // No open booking payment to resume, or a transient failure looking
        // for one — either way the customer just sees the normal wizard.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The resume offer retires itself the moment the checkout it points at
  // stops being payable.
  //
  // `listOpenBookingPaymentForCustomer` already refuses to hand back a payment
  // past its expiry, so this never fires on arrival — it exists for the offer
  // that lapses while it sits on the wizard, which a lifetime measured in
  // minutes makes easy. Past that point the prompt is a trap: PayWay has
  // closed the checkout, `expireStaleBookingHolds` has released the court, and
  // "Continue" would buy a spinner and then "couldn't confirm".
  //
  // A timer rather than a check during render, because `Date.now()` is impure
  // there (react-hooks/purity, enforced by the React Compiler) — and it reads
  // better anyway: the prompt disappears exactly when it goes dead, instead of
  // lingering until something else happens to re-render.
  useEffect(() => {
    const expiresAtMs = resumablePayment?.expiresAtMs;
    // Null expiry: the server gave none, so nothing says this is dead. Keep
    // the offer — the server vouched for the row by returning it at all.
    if (expiresAtMs == null) return;
    // Clamped rather than branched: an offer that is already dead on arrival
    // retires on the next tick, through the same timer as every other case.
    // Clearing it synchronously here would be a setState during the effect
    // (react-hooks/set-state-in-effect) for no gain — nothing can be tapped
    // in the intervening tick.
    const timer = setTimeout(
      () => setResumablePayment(null),
      Math.max(0, expiresAtMs - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [resumablePayment?.expiresAtMs]);
  // The offer's countdown (2026-09-29) — same clock as the confirming screen.
  const offerTimeLeft = useTimeLeft(resumablePayment?.expiresAtMs);

  // Poll only while an ABA checkout is active. Tied to `bookingCheckout`
  // alone (not `step`) so leaving the confirming screen — the checkout
  // settling, one way or the other — stops the interval immediately, the
  // same guarantee topup-sheet.tsx's poll makes for its sheet's `open` flag.
  useEffect(() => {
    if (!bookingCheckout) return;
    // Resolves to "couldn't confirm" the moment the checkout closes — when
    // the countdown hits 0:00 or a poll reads `expired`, no extra wait
    // (user, 2026-09-29). A payment landing later still becomes credit.
    const resolveUnconfirmed = () => {
      clearInterval(timer);
      setUnconfirmedInfo({
        bookingNo: bookingCheckout.bookingNo,
        tranId: bookingCheckout.tranId,
        amount: bookingCheckout.amount,
      });
      setStep("unconfirmed");
      setBookingCheckout(null);
      setResumablePayment(null);
      // The booking is `expired` and its slots are gone; a late settlement
      // would land as credit. Both lists are stale either way.
      globalMutate("/api/customer/bookings");
      globalMutate("/api/customer/me");
    };
    const timer = setInterval(async () => {
      try {
        const res = await customerFetcher<{
          status: string;
          settledAs: string | null;
          creditedReason: CreditedReason;
        }>(`/api/customer/payments/${bookingCheckout.tranId}`);
        if (isTerminalBookingPaymentStatus(res.status)) {
          clearInterval(timer);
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
              total: bookingCheckout.amount,
              paidVia: "aba",
              creditApplied: bookingCheckout.creditApplied,
              promoCode: bookingCheckout.promoCode,
              discount: bookingCheckout.discount,
            });
            setStep("booked");
            globalMutate("/api/customer/bookings");
            globalMutate("/api/customer/me");
          } else {
            // `failed` is terminal for every purpose (claimableStatesFor) —
            // only here is it correct to stop polling and invite a retry.
            setError("That payment didn't go through. Try again?");
          }
          setBookingCheckout(null);
          setResumablePayment(null);
        } else if (
          isCheckoutClosed(res.status, bookingCheckout.expiresAtMs, Date.now())
        ) {
          // Stays claimable — see isTerminalBookingPaymentStatus — so this is
          // never a failure and never says so.
          resolveUnconfirmed();
        }
        // Any other status (pending) — and a dropped/errored request below —
        // is not a failed payment. Keep polling.
      } catch (e) {
        if (isDefinitivePollFailure(e)) {
          // The server answered — this was not a dropped request — with a
          // definitive error. Unlike a network hiccup, or PayWay itself
          // blipping (mapped to 503, not 500), retrying this same poll will
          // fail identically forever, so surface it and stop.
          clearInterval(timer);
          setError(e.message);
          setBookingCheckout(null);
          setResumablePayment(null);
          return;
        }
        // A 503 (PayWay itself blipped), any other non-500 status, or a
        // dropped poll (no response at all) — none of these is a failed
        // payment. Keep polling — unless the checkout has closed meanwhile.
        if (isCheckoutClosed(null, bookingCheckout.expiresAtMs, Date.now())) {
          resolveUnconfirmed();
        }
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [bookingCheckout]);

  // ABA's popup shows the QR for `bookingCheckout`. Every way that ends —
  // settled, failed, the back control, "book another" — clears it, so this
  // one effect covers them all. A no-op when the popup was never opened
  // (phones, credits-only bookings).
  const closeAbaPopup = abaPopup.close;
  useEffect(() => {
    if (!bookingCheckout) closeAbaPopup();
  }, [bookingCheckout, closeAbaPopup]);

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

  const { data: availability } = useSWR<AvailabilityResponse>(
    date && activeBranchId
      ? `/api/customer/availability?date=${date}&branchId=${activeBranchId}`
      : null,
    customerFetcher,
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

  const availableMarks = useMemo(() => {
    const set = new Set<string>();
    for (const court of courts) {
      for (const hour of court.hours) if (hour.available) set.add(hour.hour);
    }
    // Only today's own marks can be in the past — a future date's hours are
    // never affected by what time it is right now.
    if (date === today) {
      const nowMinutes = hhmmToMinutes(nowHHMM());
      for (const mark of set) {
        if (hhmmToMinutes(mark) < nowMinutes) set.delete(mark);
      }
    }
    return set;
  }, [courts, date, today]);

  // Every hourly block in the day, available or not — unavailable ones render
  // muted/disabled rather than being hidden (docs/DESIGN.md → Booking flow).
  const allHourBlocks = useMemo(
    () =>
      [
        ...new Set(
          courts.flatMap((c) => c.hours.map((h) => floorToHour(h.hour))),
        ),
      ].sort(),
    [courts],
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

  function courtFits(
    court: AvailableCourt,
    start: string,
    durationMinutes: number,
  ) {
    return halfHoursFromStart(start, durationMinutes).every(
      (mark) => court.hours.find((h) => h.hour === mark)?.available,
    );
  }

  const eligibleCourts = startTime
    ? courts.filter((c) => courtFits(c, startTime, duration))
    : [];
  const selectedCourt = eligibleCourts.find((c) => c.id === courtId) ?? null;

  function courtTotal(court: AvailableCourt) {
    if (!startTime) return 0;
    return halfHoursFromStart(startTime, duration).reduce(
      (sum, mark) =>
        sum +
        Number(court.hours.find((h) => h.hour === mark)?.fullCourtRate ?? 0),
      0,
    );
  }

  const total = selectedCourt ? courtTotal(selectedCourt) : 0;

  // A quote is priced against one exact selection, so changing the court, start
  // time, duration, date or branch has to invalidate it. Comparing the two
  // rather than clearing the state on change means a customer who changes their
  // mind and changes it back doesn't lose the code they already applied —
  // the same selection is the same price, so the same quote still holds.
  const selectionKey = [
    courtId,
    startTime,
    duration,
    date,
    activeBranchId,
    activeCourtTypeId,
  ].join("|");
  const appliedPromo = promo && promo.key === selectionKey ? promo : null;

  // `total` is what the court hours cost; `payable` is what the customer is
  // actually charged once a promo code is applied.
  const discount = appliedPromo ? Math.min(appliedPromo.discount, total) : 0;
  const payable = Math.round((total - discount) * 100) / 100;

  // Priced against the first court that fits — the stepper doesn't know which
  // court will be picked yet, only whether the block itself is bookable.
  const durationReferenceCourt = courts[0];
  const durationFits = startTime
    ? courts.some((c) => courtFits(c, startTime, duration))
    : false;
  const durationPrice =
    durationFits && durationReferenceCourt && startTime
      ? halfHoursFromStart(startTime, duration).reduce(
          (sum, mark) =>
            sum +
            Number(
              durationReferenceCourt.hours.find((h) => h.hour === mark)
                ?.fullCourtRate ?? 0,
            ),
          0,
        )
      : null;
  const canDecreaseDuration =
    duration - 30 >= MIN_DURATION_MINUTES &&
    (startTime
      ? courts.some((c) => courtFits(c, startTime, duration - 30))
      : false);
  const canIncreaseDuration =
    duration + 30 <= MAX_DURATION_MINUTES &&
    (startTime
      ? courts.some((c) => courtFits(c, startTime, duration + 30))
      : false);

  const branchName =
    (activeBranchId &&
      branches?.branches.find((b) => b.id === activeBranchId)?.name) ||
    venue?.branch.name ||
    "";
  const contextLine =
    date && startTime
      ? `${new Date(`${date}T00:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} · ${hhmmTo12Hour(startTime)} · ${branchName}`
      : undefined;
  // The summary card's own when-line. The header eyebrow above it is a
  // breadcrumb the customer scrolls past; this card is the thing they read
  // before paying, so the slot they are buying — day, start AND end — is
  // stated inside it rather than left to be reconstructed from the header
  // plus the duration on the court row.
  const whenLine =
    date && startTime
      ? `${new Date(`${date}T00:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} · ${hhmmTo12Hour(startTime)}–${hhmmTo12Hour(minutesToHHMM(hhmmToMinutes(startTime) + duration))}`
      : undefined;

  function pickCourtType(id: string) {
    haptic();
    setCourtTypeId(id);
    setStartTime(null);
    setCourtId(null);
  }

  function pickDate(day: string) {
    haptic();
    setSelectedDate(day);
    setStartTime(null);
    setCourtId(null);
  }

  function pickHourBlock(block: string) {
    if (!availableMarks.has(block)) return;
    haptic();
    const halfHour = minutesToHHMM(hhmmToMinutes(block) + 30);
    const options = [block, halfHour].filter((mark) =>
      availableMarks.has(mark),
    );
    setStartTime(options[0] ?? null);
    setCourtId(null);
  }

  function pickDuration(minutes: number) {
    haptic();
    setDuration(minutes);
    setCourtId(null);
  }

  function stepDuration(deltaMinutes: number) {
    const next = duration + deltaMinutes;
    if (next < MIN_DURATION_MINUTES || next > MAX_DURATION_MINUTES) return;
    pickDuration(next);
  }

  function selectCourt(id: string) {
    haptic();
    setCourtId(id);
  }

  /** The selection both /api/customer/bookings and the promo quote take — one
   *  definition so a quote can never describe a different booking than the one
   *  that gets created. */
  function selectionBody() {
    if (!date || !startTime || !selectedCourt) return null;
    return {
      courtId: selectedCourt.id,
      date,
      hours: halfHoursFromStart(startTime, duration),
      pricingMode: "full_court" as const,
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
        coupon: { redeemCode: string } | null;
      }>("/api/customer/coupons/apply", { ...selection, redeemCode: code });
      if (!quote.coupon) return;
      setPromo({
        code: quote.coupon.redeemCode,
        discount: quote.discount,
        creditApplied: quote.creditApplied,
        bankDue: quote.bankDue,
        key: selectionKey,
      });
      setPromoInput(quote.coupon.redeemCode);
    } catch (e) {
      setPromoError(
        e instanceof Error ? e.message : "Couldn't apply that code.",
      );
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

  /** C3: what tapping "Continue" on the resume prompt does — enters the
   *  confirming screen for the payment the resume lookup found, the same
   *  shape the old unconditional-on-mount effect used to build, just gated
   *  on an explicit tap instead of firing on every mount. No QR/deeplink:
   *  those lived only in the component state that was lost when this
   *  component remounted, not in the payment row — the confirming screen
   *  renders a generic confirming state for that case
   *  (`isResumedBookingCheckout`), same as before this fix. */
  function resumeBookingPayment() {
    if (!resumablePayment) return;
    haptic();
    setBookingCheckout({
      tranId: resumablePayment.tranId,
      amount: resumablePayment.amount,
      bookingNo: resumablePayment.bookingNo,
      court: "—",
      // Task 8: real, not a placeholder — GET /api/customer/payments/open
      // now reads the booking's BookingPaymentAllocation row itself, so a
      // resumed split payment gets the same confirming-screen copy and the
      // same two-row receipt as a fresh one.
      creditApplied: resumablePayment.creditApplied,
      // No coupon here, and deliberately not guessed at: the resume lookup
      // answers for the Payment row, which carries none, and the component
      // state holding the code the customer typed is exactly what was lost on
      // the remount this path exists to recover from. The receipt omits the
      // promo row rather than asserting a discount it cannot verify — the
      // booking itself still records the real one either way.
      promoCode: null,
      discount: 0,
      expiresAtMs: resumablePayment.expiresAtMs,
    });
    setResumablePayment(null);
    setStep("payment");
  }

  /** The confirming screen's back button (2026-10-06): the customer is not
   *  paying this checkout, so the server releases the court now instead of
   *  at the hold's expiry, and they land back on the summary to Pay again
   *  (a fresh booking) or go elsewhere. The server asks ABA first — if it
   *  was paid after all, this screen stays and the poll shows the receipt.
   *  Closing ABA's popup alone does none of this: they may still be paying
   *  on another phone or in the ABA app. If the request itself fails, it
   *  falls back to the old exit — the payment stays resumable. */
  const [leavingCheckout, setLeavingCheckout] = useState(false);
  async function leaveCheckout() {
    if (!bookingCheckout || leavingCheckout) return;
    haptic();
    const checkout = bookingCheckout;
    setLeavingCheckout(true);
    try {
      const res = await customerPost<{
        outcome: "paid" | "released" | "unchanged";
      }>(`/api/customer/payments/${checkout.tranId}/abandon`);
      if (res.outcome === "paid") {
        toast.success("Your payment went through — confirming your booking.");
        return;
      }
      setBookingCheckout(null);
      setResumablePayment(null);
      toast("Payment cancelled — the court is free. You can pay again.");
      globalMutate(
        (key) =>
          typeof key === "string" &&
          (key.startsWith("/api/customer/availability") ||
            key === "/api/customer/bookings"),
      );
    } catch {
      setResumablePayment({
        tranId: checkout.tranId,
        amount: checkout.amount,
        bookingNo: checkout.bookingNo,
        creditApplied: checkout.creditApplied,
        expiresAtMs: checkout.expiresAtMs,
      });
      setBookingCheckout(null);
    } finally {
      setLeavingCheckout(false);
    }
  }

  async function confirmBooking() {
    const selection = selectionBody();
    if (!selection || !selectedCourt) return;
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
    // The button is disabled while an offer is showing, so this only clears
    // one that appeared mid-submit (the resume lookup landing late).
    setResumablePayment(null);
    try {
      // The server owns the numbers: it applies the promo, then the
      // customer's credits, then prices whatever remains against the bank —
      // and `res.payment` being present (not any arithmetic here) is what
      // says a bank remainder is owed.
      const res = await customerPost<{
        booking: { id: string; no: string };
        payment?: { tranId: string; expiresAt: string };
        breakdown: {
          total: number;
          discount: number;
          creditApplied: number;
          bankDue: number;
        };
      }>("/api/customer/bookings", {
        ...selection,
        ...(appliedPromo ? { redeemCode: appliedPromo.code } : {}),
        paymentOption: ABA_PAYMENT_OPTION,
        ...(activePayWith ? { payWith: activePayWith } : {}),
      });

      if (res.payment) {
        setBookingCheckout({
          tranId: res.payment.tranId,
          amount: res.breakdown.bankDue,
          bookingNo: res.booking.no,
          court: selectedCourt.code,
          creditApplied: res.breakdown.creditApplied,
          promoCode: appliedPromo?.code ?? null,
          discount: res.breakdown.discount,
          expiresAtMs: new Date(res.payment.expiresAt).getTime(),
        });
        // ABA's checkout popup, right here in the Mini App — a modal on
        // Telegram Desktop/Web, ABA's bottom sheet on phones. Not a Telegram
        // call, so running after the `await` is fine. The poll above keeps
        // running underneath and flips this screen to the receipt the moment
        // ABA confirms. (Outside Telegram this falls back to opening the
        // checkout in a new tab — see useAbaPopupCheckout.)
        abaPopup.open(res.payment.tranId);
        return;
      }

      // No bank remainder — credits covered it all, and the booking is
      // already confirmed.
      setReceipt({
        bookingNo: res.booking.no,
        court: selectedCourt.code,
        total: res.breakdown.total,
        paidVia: "credits",
        // The whole total — shown on the receipt as the Credits row.
        creditApplied: res.breakdown.creditApplied,
        promoCode: appliedPromo?.code ?? null,
        discount: res.breakdown.discount,
      });
      setStep("booked");
      globalMutate("/api/customer/bookings");
      globalMutate("/api/customer/me");
    } catch (e) {
      // A promo rejected at confirm time (its last use taken since APPLY) comes
      // back here — drop it so the customer sees the real price rather than a
      // discount the server just refused.
      if (appliedPromo) removePromo();
      setError(e instanceof Error ? e.message : "Failed to create booking.");
    } finally {
      setSubmitting(false);
    }
  }

  function bookAnother() {
    setStep("court");
    setStartTime(null);
    setCourtId(null);
    setBookingCheckout(null);
    setResumablePayment(null);
    setReceipt(null);
    setCreditedInfo(null);
    setUnconfirmedInfo(null);
    setError(null);
    setPromo(null);
    setPromoInput("");
    setPromoError(null);
    setPayWith(null);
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
  // A court that was selected and has since vanished from the availability
  // data SWR keeps revalidating. `courtId` survives; `selectedCourt` does
  // not — and everything downstream (the card's figures, confirmBooking's own
  // early return) quietly becomes a no-op. Surfaced rather than silent.
  const courtGone = courtId != null && selectedCourt == null;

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
    const receiptSubtotal =
      Math.round((receiptNet + receipt.discount) * 100) / 100;
    // A resumed checkout lost the wizard state, so these fall back to "—"
    // exactly as the old summary rows did.
    const receiptTag =
      selectedCourt?.game?.name ?? selectedCourt?.courtType.name ?? null;
    const receiptDate = date ? ticketDate(date) : "—";
    const receiptTime = startTime
      ? `${hhmmTo12Hour(startTime)} - ${hhmmTo12Hour(minutesToHHMM(hhmmToMinutes(startTime) + duration))}`
      : "—";
    return (
      <div className="flex min-h-screen flex-col justify-center pt-10 pb-28">
        {/* <div className="flex flex-col items-center px-5 text-center">
          <div className="brand-gradient-bg card-shadow-lg flex h-14 w-14 items-center justify-center rounded-full">
            <Check className="h-7 w-7 text-white" />
          </div>
          <h1
            className="mt-5 inline-block -skew-x-3 text-[26px] leading-none uppercase text-[#16151F]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            YOU&apos;RE <span className="brand-gradient-text">BOOKED!</span>
          </h1>
          <p className="mt-2 text-[13px] text-[#6B685F]">
            A confirmation has been successfully sent. See you on the court.
          </p>
        </div> */}

        <BookingTicket
          branch={branchName}
          court={receipt.court}
          tag={receiptTag}
          date={receiptDate}
          time={receiptTime}
          // The court's full price; the promo and credits are their own rows.
          lineItem={{
            label: `1x Court · ${formatDurationMinutes(duration)}`,
            value: (
              <span className="font-bold text-[#16151F]">
                {formatCurrency(receiptSubtotal)}
              </span>
            ),
          }}
          bookingNo={receipt.bookingNo}
          roomy
        >
          {/* Gated on the amount, not on the code: a resumed checkout knows
              neither (see resumeBookingPayment), and a code that somehow took
              nothing off is not worth a row. */}
          {receipt.discount > 0 ? (
            <TicketRow
              label={
                receipt.promoCode ? `Promo · ${receipt.promoCode}` : "Promo"
              }
              value={`−${formatCurrency(receipt.discount)}`}
            />
          ) : null}
          {/* Same rows as the booking detail ticket and the admin card
              (2026-10-02): Total, the credit that paid it (if any), then
              Total Booking — the price after promo, never less credit. No
              Subtotal row: the line item above already carries the court's
              price, and the rule only separates Total from a promo. */}
          <TicketRow
            label="Total"
            value={formatCurrency(receiptNet)}
            divided={receipt.discount > 0}
          />
          {receipt.creditApplied > 0 ? (
            <TicketRow
              label="Credits"
              value={`−${formatCurrency(receipt.creditApplied)}`}
            />
          ) : null}
          <TicketRow
            label="Total Booking"
            value={formatCurrency(receiptNet)}
            total
            divided
          />
        </BookingTicket>

        <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
          <button
            onClick={() => router.push("/")}
            className="brand-gradient-bg min-h-11 w-full rounded-2xl text-[12.5px] font-bold uppercase tracking-wide text-white"
          >
            Home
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
          <h1
            className="mt-5 inline-block -skew-x-3 text-[26px] leading-none uppercase text-[#16151F]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            YOU&apos;VE BEEN{" "}
            <span className="brand-gradient-text">CREDITED</span>
          </h1>
          <p className="mt-2 text-[13px] text-[#6B685F]">{credited.body}</p>
        </div>

        <div className="card-shadow mx-5 mt-6 space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
          <SummaryRow
            label="Credited to your balance"
            value={formatCurrency(creditedInfo.amount)}
          />
          {credited.detail ? (
            <SummaryRow
              label={credited.detail.label}
              value={credited.detail.value}
            />
          ) : null}
        </div>

        <div className="mt-6 px-5 pb-4">
          <button
            onClick={bookAnother}
            className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase text-white"
          >
            Book again
          </button>
        </div>
      </div>
    );
  }

  // The checkout closed (countdown at 0:00, or a poll read `expired`) — see
  // `isCheckoutClosed`. Deliberately NOT an error screen: nothing here
  // claims the payment failed, because it may still be settled by the
  // push-back webhook, in which case it arrives as credit (the booking's slots
  // are already gone, so it can no longer arrive as a court). What this screen
  // owes the customer is the two true facts — the court was released, and
  // their money is not lost — plus a way onward.
  //
  // No way back to the checkout here: it really is closed at ABA by this
  // point (`BOOKING_PAYMENT_LIFETIME_MINUTES` has elapsed), so offering it
  // would send the customer to a dead page.
  if (step === "unconfirmed" && unconfirmedInfo) {
    return (
      <div className="flex min-h-screen flex-col justify-center py-10">
        <div className="flex flex-col items-center px-5 text-center">
          <div className="card-shadow-lg flex h-14 w-14 items-center justify-center rounded-full bg-[#F0A202]">
            <TriangleAlert className="h-7 w-7 text-white" />
          </div>
          <h1
            className="mt-5 inline-block -skew-x-3 text-[26px] leading-none uppercase text-[#16151F]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            COULDN&apos;T <span className="brand-gradient-text">CONFIRM</span>
          </h1>
          <p className="mt-2 text-[13px] text-[#6B685F]">
            We didn&apos;t hear back from the bank in time, so the court was
            released. If your payment did go through, it will arrive as credit
            on your balance — nothing is lost.
          </p>
        </div>

        <div className="card-shadow mx-5 mt-6 space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
          <SummaryRow label="Booking" value={unconfirmedInfo.bookingNo} />
          <SummaryRow
            label="Amount"
            value={formatCurrency(unconfirmedInfo.amount)}
          />
          <SummaryRow label="Ref" value={unconfirmedInfo.tranId} />
        </div>

        <div className="mt-6 space-y-3 px-5 pb-4">
          <button
            onClick={bookAnother}
            className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase text-white"
          >
            Try booking again
          </button>
          <button
            onClick={() => router.push("/bookings")}
            className="min-h-11 w-full rounded-full border border-[#E1DDD3] bg-white text-[12.5px] font-bold uppercase text-[#16151F]"
          >
            View my bookings
          </button>
        </div>
      </div>
    );
  }

  // docs/screens "05 - Processing" — a bare full-page state (no header).
  //
  // One screen for every ABA checkout, fresh or resumed. On phones the
  // checkout is opened in a real browser (confirmBooking above), because its
  // `abamobilebank://` hand-off cannot fire from inside Telegram's WebView or
  // a cross-origin subframe. On Telegram Desktop/Web it is ABA's popup over
  // this screen, where the customer scans the QR with their phone. Either
  // way, what is left on our side is the waiting.
  //
  // Credits skip the reference's "Ref: ABA-…" pill — that's a gateway
  // reference number from the ABA flow, which credits never have — but for
  // ABA we do have one, shown in the same mono treatment topup-sheet.tsx
  // uses for its own `tranId`.
  //
  // C3: unlike before this fix, this screen is never a dead end — a
  // `bookingCheckout` (i.e. this is the ABA flow, not a synchronous credits
  // submission) gets a back control (`leaveCheckout`, 2026-10-06) that
  // releases the booking and returns to the summary; leaving via it (or the
  // poll settling) clears `bookingCheckout`, which also stops the poll
  // effect above.
  if (step === "payment" && (submitting || bookingCheckout)) {
    const isAbaFlow = bankDue > 0 || bookingCheckout != null;
    return (
      <div className="relative flex min-h-[70vh] flex-col items-center justify-center px-5 text-center">
        {bookingCheckout ? (
          <button
            onClick={leaveCheckout}
            disabled={leavingCheckout}
            aria-label="Back to booking"
            className="card-shadow absolute left-5 top-5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E1DDD3] bg-white"
          >
            <ChevronLeft className="h-4 w-4 text-[#16151F]" />
          </button>
        ) : null}
        <svg
          viewBox="0 0 100 100"
          className="h-16 w-16 animate-spin"
          style={{ animationDuration: "0.9s" }}
        >
          <circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            stroke="#E4E1F5"
            strokeWidth="8"
          />
          <circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            stroke="#1E3FBF"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray="66 264"
          />
        </svg>
        <h1
          className="mt-6 inline-block -skew-x-3 text-[26px] leading-none uppercase text-[#16151F]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          CONFIRMING YOUR <span className="brand-gradient-text">PAYMENT</span>
        </h1>
        <p className="mt-2 text-[13px] text-[#6B685F]">
          {isAbaFlow ? (
            bookingCheckout ? (
              bookingCheckout.creditApplied > 0 ? (
                <>
                  {abaPopup.inApp && !abaPopup.phone
                    ? `Scan the QR code to pay ${formatCurrency(bookingCheckout.amount)}.`
                    : `Finish paying ${formatCurrency(bookingCheckout.amount)} in the ABA checkout.`}{" "}
                  Your {formatCurrency(bookingCheckout.creditApplied)} of
                  credits are applied when it completes.
                </>
              ) : abaPopup.inApp && !abaPopup.phone ? (
                <>
                  Scan the QR code with ABA Mobile or any KHQR banking app —
                  this screen updates by itself once ABA confirms.
                </>
              ) : (
                <>
                  Finish paying in the ABA checkout, then come back here — this
                  screen updates by itself once ABA confirms.
                </>
              )
            ) : (
              <>Starting your ABA PayWay checkout…</>
            )
          ) : (
            <>
              Hang tight — we&apos;re confirming your credits payment. This
              usually takes a few seconds.
            </>
          )}
        </p>

        <TimeLeft expiresAtMs={bookingCheckout?.expiresAtMs} />
        {bookingCheckout ? (
          <p className="mt-2 font-mono text-[11px] text-[#8A8598]">
            Ref: {bookingCheckout.tranId}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader
        title={
          step === "duration-courts"
            ? "DURATION &"
            : step === "payment"
              ? "BOOKING"
              : undefined
        }
        // Payment carries no gradient accent: the card below it already owns
        // the screen's one emphatic moment (the bold total), and a second
        // gradient on the headline competes with it.
        accent={
          step === "court"
            ? undefined
            : step === "duration-courts"
              ? "COURTS"
              : "SUMMARY"
        }
        step={
          step === "court"
            ? "BOOK A COURT"
            : step === "duration-courts"
              ? "STEP 2 OF 3"
              : "STEP 3 OF 3"
        }
        // Step 2 only. On payment the summary card below states the day,
        // time and branch itself, so the eyebrow would be the same facts
        // twice on one screen — and the card is the copy that counts, since
        // it is what the customer checks before paying.
        eyebrow={step === "duration-courts" ? contextLine : undefined}
        onBack={
          step === "court"
            ? () => router.push("/")
            : () =>
                setStep(
                  step === "duration-courts" ? "court" : "duration-courts",
                )
        }
      />

      {/* C3: an unobtrusive offer, not a takeover — a payment resumed from
       *  the server sits here on whichever wizard step the customer is on,
       *  rather than forcing the confirming screen open on every mount. Only
       *  shown while nothing else is already confirming
       *  (`resumeBookingPayment` clears this the moment it's tapped). */}
      {resumablePayment ? (
        <section className="mx-5 mt-4 flex items-center justify-between gap-3 rounded-2xl border border-brand-blue bg-[#F3F5FF] px-4 py-3">
          <div className="min-w-0">
            <p className="text-[12.5px] font-bold text-[#16151F]">
              Payment in progress
            </p>
            <p className="truncate text-[11.5px] text-[#6B685F]">
              Booking {resumablePayment.bookingNo} ·{" "}
              {formatCurrency(resumablePayment.amount)}
              {offerTimeLeft ? ` · ${offerTimeLeft}` : ""}
            </p>
          </div>
          <button
            onClick={resumeBookingPayment}
            className="min-h-9 shrink-0 rounded-full bg-brand-blue px-4 text-[11.5px] font-bold uppercase tracking-wide text-white"
          >
            Continue
          </button>
        </section>
      ) : null}

      {step === "court" ? (
        <>
          <section className="px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              Court type
            </p>
            {!availability ? (
              <CourtTypeSkeleton />
            ) : (
              <div className="flex gap-2">
                {courtTypes.map((type) => {
                  return (
                    <button
                      key={type.id}
                      onClick={() => pickCourtType(type.id)}
                      className={`flex min-h-11 flex-1 items-center justify-center gap-2 rounded-2xl border text-[12.5px] font-bold uppercase ${
                        activeCourtTypeId === type.id
                          ? "border-brand-blue bg-brand-blue text-white"
                          : "card-shadow border-[#E1DDD3] bg-white text-[#16151F]"
                      }`}
                    >
                      <CourtTypeIcon name={type.name} />
                      {type.name}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="mt-4 px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              Pick a date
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
                      {parsed.toLocaleDateString("en-US", { weekday: "short" })}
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
              Choose a time
            </p>
            {!date || !activeCourtTypeId || !availability ? (
              <TimeGridSkeleton />
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {allHourBlocks.map((block) => {
                  const isActive = selectedBlock === block;
                  const isAvailable = availableMarks.has(block);
                  return (
                    <button
                      key={block}
                      onClick={() => pickHourBlock(block)}
                      disabled={!isAvailable}
                      className={`min-h-11 rounded-2xl border text-[12.5px] font-bold ${
                        isActive
                          ? "border-brand-blue bg-brand-blue text-white"
                          : isAvailable
                            ? "card-shadow border-[#E1DDD3] bg-white text-[#16151F]"
                            : "border-[#E1DDD3] bg-white text-[#C9C6BD]"
                      }`}
                    >
                      {hhmmTo12Hour(block)}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {subOptions.length > 1 ? (
            <section ref={startTimeSectionRef} className="mt-4 px-5">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
                Start time
              </p>
              <div className="flex gap-2">
                {subOptions.map((mark) => (
                  <button
                    key={mark}
                    onClick={() => {
                      haptic();
                      setStartTime(mark);
                      setCourtId(null);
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

          {/* Reserves the space the fixed bar below occupies. */}
          <div className="h-24" />

          <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
            <button
              onClick={() => setStep("duration-courts")}
              disabled={!date || !activeCourtTypeId || !startTime}
              className="brand-gradient-bg min-h-11 w-full rounded-2xl text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              Continue
            </button>
          </div>
        </>
      ) : null}

      {step === "duration-courts" ? (
        <>
          <section className="px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              Select duration
            </p>
            {/* Chip-style duration picker — kept for reference, replaced below by the -/+ stepper.
            <div className="flex flex-wrap gap-2">
              {SESSION_DURATIONS_MINUTES.map((minutes) => {
                const fits = startTime
                  ? courts.some((c) => courtFits(c, startTime, minutes))
                  : false;
                const referenceCourt = courts[0];
                const price =
                  fits && referenceCourt && startTime
                    ? halfHoursFromStart(startTime, minutes).reduce(
                        (sum, mark) =>
                          sum +
                          Number(
                            referenceCourt.hours.find((h) => h.hour === mark)
                              ?.fullCourtRate ?? 0,
                          ),
                        0,
                      )
                    : null;
                const isSelected = duration === minutes;
                return (
                  <button
                    key={minutes}
                    disabled={!fits}
                    onClick={() => pickDuration(minutes)}
                    className={`min-h-11 rounded-2xl border px-3 text-center ${
                      isSelected
                        ? "border-brand-blue bg-brand-blue text-white"
                        : "card-shadow border-[#E1DDD3] bg-white text-[#16151F]"
                    } disabled:opacity-40`}
                  >
                    <span className="block text-[12.5px] font-bold">
                      {formatDurationMinutes(minutes)}
                    </span>
                    {price != null ? (
                      <span className="block text-[11px] opacity-80">
                        {formatCurrency(price)}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            */}
            <div className="flex items-center justify-center gap-5">
              <button
                type="button"
                onClick={() => stepDuration(-30)}
                disabled={!canDecreaseDuration}
                aria-label="Decrease duration by 30 minutes"
                className="card-shadow flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#E1DDD3] bg-white text-[18px] font-bold text-[#16151F] disabled:opacity-40"
              >
                −
              </button>
              <div className="min-w-24 text-center">
                <span
                  className="block text-[17px]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {formatDurationMinutes(duration)}
                </span>
                {!availability ? (
                  <DurationPriceSkeleton />
                ) : durationPrice != null ? (
                  <span className="block text-[11px] text-[#6B685F]">
                    {formatCurrency(durationPrice)}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => stepDuration(30)}
                disabled={!canIncreaseDuration}
                aria-label="Increase duration by 30 minutes"
                className="card-shadow flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#E1DDD3] bg-white text-[18px] font-bold text-[#16151F] disabled:opacity-40"
              >
                +
              </button>
            </div>
            {startTime ? (
              <p className="mt-2 text-[11.5px] text-[#8A8598]">
                Ends at{" "}
                {hhmmTo12Hour(
                  minutesToHHMM(hhmmToMinutes(startTime) + duration),
                )}{" "}
                — courts below show availability for the full block.
              </p>
            ) : null}
          </section>

          <section className="mt-5 px-5">
            <div className="flex items-baseline justify-between">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
                Choose a court
              </p>
              <p className="text-[11.5px] font-bold text-brand-blue">
                {selectedCourt ? selectedCourt.code : "None selected"}
              </p>
            </div>
            {/* Without this, a missing availability response would read as
              "no courts fit" rather than "still loading". */}
            {!availability ? (
              <CourtListSkeleton />
            ) : eligibleCourts.length === 0 ? (
              <p className="mt-2 text-[12.5px] text-[#6B685F]">
                No courts fit that duration — try a shorter block.
              </p>
            ) : (
              <div className="mt-2 space-y-2">
                {eligibleCourts.map((court) => {
                  const isSelected = courtId === court.id;
                  return (
                    <button
                      key={court.id}
                      onClick={() => selectCourt(court.id)}
                      className={`card-shadow flex w-full items-center justify-between rounded-2xl border bg-white p-3.5 text-left ${
                        isSelected
                          ? "border-brand-blue bg-[#F3F5FF]"
                          : "border-[#E1DDD3]"
                      }`}
                    >
                      <div>
                        <p className="text-[13.5px] font-bold text-[#16151F]">
                          {court.code}
                        </p>
                        <p className="text-[11.5px] text-[#6B685F]">
                          {court.descriptor ?? court.courtType.name}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-[13px] font-bold text-[#16151F]">
                          {formatCurrency(courtTotal(court))}
                        </span>
                        <RadioDot selected={isSelected} />
                      </div>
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
              onClick={() => setStep("payment")}
              disabled={!courtId}
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              Continue to payment
            </button>
          </div>
        </>
      ) : null}

      {step === "payment" ? (
        <>
          <section className="px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              Promo code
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
                placeholder="Enter code (optional)"
                aria-label="Promo code"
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
                {applyingPromo ? "…" : appliedPromo ? "Remove" : "Apply"}
              </button>
            </div>
            {promoError ? (
              <p className="mt-2 rounded-2xl bg-danger-bg px-4 py-2.5 text-[12px] text-danger-text">
                {promoError}
              </p>
            ) : null}
          </section>

          {/* Payment Method (2026-10-05, after the client's reference): one
           *  white card, a full-width row per method. No amount on the rows
           *  (2026-10-07) — the summary below carries it. Never disabled: a
           *  short balance can still be picked, and Pay shows why under the
           *  Credit row (confirmBooking) — no shortfall line on the row (2026-10-07). */}
          <section className="mt-5 px-5">
            <div className="card-shadow rounded-3xl border border-[#E1DDD3] bg-white p-4">
              <h2 className="mb-3 text-[16px] font-bold text-[#16151F]">
                Payment Method
              </h2>
              <div
                className="space-y-2.5"
                role="radiogroup"
                aria-label="Payment Method"
              >
                {(
                  [
                    {
                      id: "credits",
                      Icon: Wallet,
                      label: "Credit",
                      hint: `Balance ${formatCurrency(creditBalance)}`,
                    },
                    {
                      id: "khqr",
                      Icon: Landmark,
                      label: "ABA KHQR",
                      hint: "ABA or any bank app",
                    },
                  ] as const
                ).map(({ id, Icon, label, hint }) => {
                  const isActive = payWith === id;
                  const showShort =
                    id === "credits" &&
                    isActive &&
                    creditShortShown &&
                    !creditCovers;
                  return (
                    <div key={id}>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={isActive}
                        aria-describedby={
                          showShort ? "credit-short" : undefined
                        }
                        onClick={() => pickPayWith(id)}
                        className={`flex w-full transform-gpu items-center gap-3 rounded-2xl border p-3.5 text-left transition-colors duration-150 active:scale-[0.99] ${
                          showShort
                            ? "border-danger-text bg-danger-bg"
                            : isActive
                              ? "border-brand-blue bg-[#F3F5FF]"
                              : "border-[#E1DDD3] bg-white"
                        }`}
                      >
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EFF1FC] text-brand-blue">
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[14px] font-bold whitespace-nowrap text-[#16151F]">
                            {label}
                          </span>
                          <span className="block text-[12px] text-[#6B685F]">
                            {hint}
                          </span>
                        </span>
                        <RadioDot selected={isActive} />
                      </button>
                      {showShort ? (
                        <p
                          id="credit-short"
                          ref={creditShortRef}
                          role="alert"
                          className="mt-1.5 px-1 text-[12px] font-bold text-danger-text"
                        >
                          Not enough credits balance
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="mt-5 px-5">
            <div className="card-shadow space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
              {/* Branch first, above the money. It used to sit between the
               *  split and the total, which broke the one thing the card has
               *  to do: read as a single uninterrupted arithmetic — court fee,
               *  less promo, less credits, equals what you pay now. */}
              <SummaryRow label="Branch" value={branchName} />
              {selectedCourt ? (
                <SummaryRow
                  label={`${selectedCourt.courtType.name} ${selectedCourt.code} · ${formatDurationMinutes(duration)}`}
                  value={formatCurrency(total)}
                />
              ) : null}
              {whenLine ? (
                <SummaryRow label="Date & time" value={whenLine} />
              ) : null}
              {/* Always shown, "—" until a code is applied — the reference keeps
               *  the line in place so the total's makeup doesn't shift around. */}
              <SummaryRow
                label={
                  appliedPromo
                    ? `Promo code (${appliedPromo.code})`
                    : "Promo code"
                }
                value={discount > 0 ? `−${formatCurrency(discount)}` : "—"}
              />
              {/* The deduction is the row's own bold figure, struck through
               *  rather than signed: the credits are spent, and a line through
               *  the amount says so at a glance without the reader having to
               *  spot a minus sign among a column of similar figures. The
               *  spoken form is restored in `SummaryRow` — a strikethrough is
               *  silent to a screen reader, so the row emits "minus $15.00".
               *  What's left of the balance rides inline behind it in the
               *  regular weight, on the same line, so the two numbers don't
               *  read as equally important.
               *
               *  "credits left", not "left". Sitting at the end of a column of
               *  money on a payment screen, a bare "$5.00 left" reads just as
               *  naturally as "$5.00 still to pay" — the single thing it must
               *  never be mistaken for here. Naming the noun costs a word and
               *  removes the ambiguity outright; repeating the row's own label
               *  is the right trade for customers reading English as a second
               *  language (see the bilingual note in docs/DESIGN.md).
               *
               *  Always shown (2026-10-05), "—" until Credit is picked —
               *  same as the Promo code row, so the card doesn't change shape
               *  when the customer switches payment method. */}
              {creditApplied > 0 ? (
                <SummaryRow
                  label="Credit"
                  value={formatCurrency(creditApplied)}
                  struck
                  hint={`${formatCurrency(
                    Math.round(
                      (me.customer.creditBalance - creditApplied) * 100,
                    ) / 100,
                  )} credits left`}
                />
              ) : (
                <SummaryRow label="Credit" value="—" />
              )}
              {/* The bold row IS the bank half when there is one — per the
               *  spec, and because a gross "Total" sitting under a −$15.00
               *  credits line reads as though the credits were never applied.
               *  There is no separate bank line above it: this IS that
               *  line, which is why it is labelled "Total". */}
              <div className="flex items-baseline justify-between border-t border-[#E1DDD3] pt-2.5">
                <span className="text-[13px] font-bold text-[#16151F]">
                  {totalRow.label}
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

          {courtGone ? (
            <p className="mx-5 mt-3 rounded-2xl bg-danger-bg px-4 py-3 text-[12.5px] text-danger-text">
              That court was just taken — go back and pick another.
            </p>
          ) : null}

          {error ? (
            <p className="mx-5 mt-3 rounded-2xl bg-danger-bg px-4 py-3 text-[12.5px] text-danger-text">
              {error}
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
              // `!selectedCourt` is a different thing entirely and does have
              // to disable it. `selectedCourt` is derived from SWR
              // availability data, so a revalidate-on-focus that drops the
              // court leaves `courtId` set but `selectedCourt` null — and
              // `confirmBooking` returns silently in that state. The button
              // looked live, did nothing, and said nothing. The banner above
              // says what happened.
              //
              // Also off while a booking payment is still open ("Payment in
              // progress" above, 2026-09-29): finish or let it close first —
              // "Continue" on that banner is the way on — rather than opening
              // a second checkout alongside it.
              //
              // And off until the customer picks how to pay (2026-10-05).
              disabled={
                submitting || !selectedCourt || !!resumablePayment || !payWith
              }
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white tabular-nums disabled:opacity-50"
            >
              {/* Just the verb (2026-10-05) — the amount is the bold Total
               *  row right above. */}
              Pay
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
