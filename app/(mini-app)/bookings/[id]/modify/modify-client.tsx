"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import useSWR, { mutate as globalMutate } from "swr";
import { Check, ChevronLeft, Coins } from "lucide-react";
import { toast } from "sonner";
import { ScreenHeader } from "../../../_components/screen-header";
import { SummaryRow } from "../../../_components/summary-row";
import { TimeLeft, useTimeLeft } from "../../../_components/time-left";
import {
  CourtListSkeleton,
  DateStripSkeleton,
  DurationPriceSkeleton,
  TimeGridSkeleton,
} from "../../../book/book-skeletons";
import {
  ChangePriceSkeleton,
  ModifyTimeStepSkeleton,
  PaymentMethodCardSkeleton,
} from "./modify-skeletons";
import { ABA_PAYMENT_OPTION } from "../../../_components/aba-checkout";
import { PaymentMethodCard } from "../../../_components/payment-method-card";
import {
  useAbaPopupCheckout,
  type AbaPopupCheckout,
} from "../../../_components/aba-popup-checkout";
import { useClientToday } from "../../../_lib/use-client-today";
import { haptic } from "../../../_lib/telegram";
import { customerFetcher, customerPost } from "../../../_lib/api";
import {
  POLL_INTERVAL_MS,
  isCheckoutClosed,
  isDefinitivePollFailure,
} from "../../../_lib/payment-poll";
import { paidWithLabel } from "../../../_lib/booking-detail";
import {
  changePaidWith,
  checkoutFromReturnUrl,
  confirmChangeLabel,
  confirmChangeQuestion,
  initialModifySelection,
  isSameSession,
  modifyDays,
  modifyPriceRows,
  modifyRedirectId,
  modifySplit,
  modifySummaryLine,
  type ModifyQuote,
  type ModifySelection,
} from "../../../_lib/modify-booking";
import {
  BookingTicket,
  TicketRow,
  ticketDate,
} from "../../../_components/booking-ticket";
import { formatCurrency } from "@/lib/format";
import type { PayWith } from "@/lib/core/payment-split";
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
  CustomerBooking,
} from "../../../_lib/types";

const MIN_DURATION_MINUTES = Math.min(...SESSION_DURATIONS_MINUTES);
const MAX_DURATION_MINUTES = Math.max(...SESSION_DURATIONS_MINUTES);

/** The server's quote (2026-10-16): the difference and the balance only —
 *  how a pricier change is paid is the customer's pick (`modifySplit`). */
type Quote = {
  oldTotal: number;
  /** New session price before the promo; `newTotal` is after it. */
  newSubTotal: number;
  newDiscountTotal: number;
  newTotal: number;
  difference: number;
  creditBalance: number;
};

/** What the result screen lists about the new session — captured at confirm
 *  time, so a checkout resumed from ABA's return URL simply has none. */
type ChangeDetails = {
  bookingNo: string;
  branch: string;
  court: string;
  /** Sport (or court type) chip on the ticket — null when unknown. */
  tag: string | null;
  date: string;
  time: string;
  duration: string;
  previousTotal: number;
  /** How the booking was paid before the change — the ticket footer for a
   *  change that took no money (2026-10-17). */
  paidWith: string[];
  /** The booking's promo, carried to the new session (2026-10-17): its code
   *  and what it takes off the new price — 0 when the booking had none. */
  promoCode: string | null;
  discount: number;
  /** How the change was settled: `difference` > 0 was paid (wholly by
   *  credit or wholly by KHQR, the customer's pick — 2026-10-16), < 0 went
   *  back to credit, 0 cost nothing. */
  payment: ModifyQuote;
};

/** The ABA payment for a pricier change, while it is being confirmed. */
type ChangeCheckout = {
  tranId: string;
  amount: number;
  details?: ChangeDetails;
  /** When the checkout closes — carried so `dismissConfirming` can rebuild
   *  the resume offer with an expiry (as book-client). Null when unknown
   *  (back from ABA's return URL). */
  expiresAtMs?: number | null;
};

/** An open change payment found on mount (or left via the back control) —
 *  offered as "Payment in progress · Continue", as the booking wizard does. */
type ResumableChangePayment = {
  tranId: string;
  amount: number;
  expiresAtMs: number | null;
};

/** The same three steps as a new booking (user, 2026-09-26). */
type Step = "time" | "duration-courts" | "summary";

type Outcome =
  | { kind: "updated"; line: string; details?: ChangeDetails }
  | { kind: "credited"; amount: number };

/** Said when the change's checkout runs out unpaid (2026-10-12; was the
 *  "Couldn't confirm" screen, as on a new booking). The booking was never
 *  touched — a change applies only once paid — and a payment landing later
 *  still arrives as credit, which the bot says (credit-notice.ts). */
const CHANGE_TIMED_OUT =
  "Payment time ran out, so your booking wasn't changed. If you already paid, it will arrive as credit.";

/** Wall-clock "now" in the viewer's timezone, as "HH:MM" (as book-client). */
function nowHHMM(): string {
  const now = new Date();
  return `${now.getHours().toString().padStart(2, "0")}:${now.getMinutes().toString().padStart(2, "0")}`;
}

function shortDate(day: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/**
 * Change a Mini App booking (2026-09-26): date, start, duration or court —
 * same sport, same branch (moving branch isn't allowed, 2026-09-30). The server quotes the difference; a pricier change
 * is paid by Credit or ABA KHQR, the customer's pick as on a new booking
 * (2026-10-16), and is applied once paid.
 */
export function ModifyClient() {
  const abaPopup = useAbaPopupCheckout();
  return (
    <>
      {abaPopup.element}
      <ModifyScreen abaPopup={abaPopup} />
    </>
  );
}

function ModifyScreen({ abaPopup }: { abaPopup: AbaPopupCheckout }) {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const today = useClientToday();

  const { data } = useSWR<{
    bookings: CustomerBooking[];
    replaced?: Record<string, string>;
  }>("/api/customer/bookings", customerFetcher);
  // Once a change is applied this id is the replaced booking; the list maps
  // it to the new one (2026-10-16), so a revalidate never shows "can't be found".
  const booking =
    data?.bookings.find((b) => b.id === (data.replaced?.[id] ?? id)) ?? null;
  const current =
    booking && booking.date
      ? { date: booking.date, hours: booking.hours, courtId: booking.courtId }
      : null;

  // Starts as the booking's own session; every pick overrides it.
  const [picked, setPicked] = useState<ModifySelection | null>(null);
  const selection =
    picked ?? (current ? initialModifySelection(current) : null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Back from the ABA app on a phone: the return URL carries the tranId.
  const [checkout, setCheckout] = useState<ChangeCheckout | null>(() =>
    checkoutFromReturnUrl(searchParams),
  );
  // Same offer-not-takeover resume as book-client's `resumablePayment`.
  const [resumablePayment, setResumablePayment] =
    useState<ResumableChangePayment | null>(null);
  // One lookup per mount, as book-client's `resumeAttemptedRef`.
  const resumeAttemptedRef = useRef(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [step, setStep] = useState<Step>("time");
  const [confirmOpen, setConfirmOpen] = useState(false);
  // How the customer pays a pricier change (2026-10-16), as on a new
  // booking: nothing preselected; Credit on a short balance stays picked and
  // Confirm shows "Not enough credits balance" under it.
  const [payWith, setPayWith] = useState<PayWith | null>(null);
  const [creditShortShown, setCreditShortShown] = useState(false);
  const creditShortRef = useRef<HTMLParagraphElement>(null);
  // A change stays at the booking's own branch — moving branch isn't
  // allowed (user, 2026-09-30; the server refuses it too).
  const branchId = booking?.branchId ?? null;

  const days = useMemo(
    () => (today && current ? modifyDays(today, current.date) : []),
    [today, current?.date], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const { data: availability } = useSWR<AvailabilityResponse>(
    booking && selection && branchId
      ? `/api/customer/availability?date=${selection.date}&branchId=${branchId}&courtTypeId=${booking.courtTypeId}&ownBookingId=${booking.id}`
      : null,
    customerFetcher,
  );
  const courts = useMemo(
    () =>
      (availability?.courts ?? []).filter(
        (c) => c.courtType.id === booking?.courtTypeId,
      ),
    [availability, booking?.courtTypeId],
  );

  const availableMarks = useMemo(() => {
    const set = new Set<string>();
    for (const court of courts) {
      for (const hour of court.hours) if (hour.available) set.add(hour.hour);
    }
    if (selection?.date === today) {
      const nowMinutes = hhmmToMinutes(nowHHMM());
      for (const mark of set) {
        if (hhmmToMinutes(mark) < nowMinutes) set.delete(mark);
      }
    }
    return set;
  }, [courts, selection?.date, today]);

  const allHourBlocks = useMemo(
    () =>
      [
        ...new Set(
          courts.flatMap((c) => c.hours.map((h) => floorToHour(h.hour))),
        ),
      ].sort(),
    [courts],
  );

  const branchName = booking ? booking.branchName : "";

  function courtFits(court: AvailableCourt, start: string, minutes: number) {
    return halfHoursFromStart(start, minutes).every(
      (mark) => court.hours.find((h) => h.hour === mark)?.available,
    );
  }

  const startTime = selection?.startTime ?? null;
  const duration = selection?.duration ?? 60;
  const selectedBlock = startTime ? floorToHour(startTime) : null;
  const subOptions = selectedBlock
    ? [selectedBlock, minutesToHHMM(hhmmToMinutes(selectedBlock) + 30)].filter(
        (m) => availableMarks.has(m),
      )
    : [];
  const eligibleCourts =
    startTime && availableMarks.has(startTime)
      ? courts.filter((c) => courtFits(c, startTime, duration))
      : [];
  const selectedCourt =
    eligibleCourts.find((c) => c.id === selection?.courtId) ?? null;
  const canDecrease =
    !!startTime &&
    duration - 30 >= MIN_DURATION_MINUTES &&
    courts.some((c) => courtFits(c, startTime, duration - 30));
  const canIncrease =
    !!startTime &&
    duration + 30 <= MAX_DURATION_MINUTES &&
    courts.some((c) => courtFits(c, startTime, duration + 30));

  function courtPrice(court: AvailableCourt) {
    if (!startTime) return 0;
    return halfHoursFromStart(startTime, duration).reduce(
      (sum, mark) =>
        sum +
        Number(court.hours.find((h) => h.hour === mark)?.fullCourtRate ?? 0),
      0,
    );
  }

  function pick(patch: Partial<ModifySelection>) {
    if (!selection) return;
    haptic();
    setError(null);
    setPicked({ ...selection, ...patch });
  }

  const same = current && selection ? isSameSession(current, selection) : true;
  const body =
    selection && selectedCourt && startTime && !same
      ? {
          courtId: selectedCourt.id,
          date: selection.date,
          hours: halfHoursFromStart(startTime, duration),
        }
      : null;

  // The server prices the change; nothing here does arithmetic on money.
  const { data: quoteData, error: quoteError } = useSWR<{ quote: Quote }>(
    body ? ["modify-quote", id, JSON.stringify(body)] : null,
    () =>
      customerPost<{ quote: Quote }>(
        `/api/customer/bookings/${id}/modify/quote`,
        body,
      ),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const quote = body ? (quoteData?.quote ?? null) : null;
  const split = quote ? modifySplit(quote.difference, payWith) : null;
  const priceRows = split ? modifyPriceRows(split) : null;
  const needsPick = !!quote && quote.difference > 0;
  // Priced on the summary step; its skeletons show until the quote is in.
  const quoteLoading = !!body && !quote && !quoteError;
  const creditCovers = !!quote && quote.creditBalance >= quote.difference;

  const whenLine =
    selection && startTime
      ? `${shortDate(selection.date)} · ${hhmmTo12Hour(startTime)}–${hhmmTo12Hour(minutesToHHMM(hhmmToMinutes(startTime) + duration))}`
      : "—";

  function changeDetails(payment: ModifyQuote): ChangeDetails | undefined {
    if (!booking || !selectedCourt || !selection || !startTime)
      return undefined;
    return {
      bookingNo: booking.no,
      branch: branchName,
      court: selectedCourt.code,
      tag: selectedCourt.game?.name ?? selectedCourt.courtType.name,
      date: ticketDate(selection.date),
      time: `${hhmmTo12Hour(startTime)} - ${hhmmTo12Hour(minutesToHHMM(hhmmToMinutes(startTime) + duration))}`,
      duration: formatDurationMinutes(duration),
      previousTotal: Number(booking.total),
      paidWith: booking.paidWith,
      promoCode: booking.promoCode,
      discount: quote?.newDiscountTotal ?? 0,
      payment,
    };
  }

  async function confirmChange() {
    if (!body) return;
    haptic("medium");
    setSubmitting(true);
    setError(null);
    // A fresh change supersedes any dangling resume offer.
    setResumablePayment(null);
    try {
      const res = await customerPost<
        | {
            status: "applied";
            difference: number;
            creditApplied: number;
            refunded: number;
          }
        | {
            status: "pending";
            bankDue: number;
            payment: { tranId: string; expiresAt: string };
          }
      >(`/api/customer/bookings/${id}/modify`, {
        ...body,
        paymentOption: ABA_PAYMENT_OPTION,
        ...(needsPick && payWith ? { payWith } : {}),
      });

      if (res.status === "pending") {
        setCheckout({
          tranId: res.payment.tranId,
          amount: res.bankDue,
          // Pending means KHQR was picked: the split the customer just
          // confirmed against (2026-10-16).
          details: changeDetails(split ?? modifySplit(res.bankDue, "khqr")),
          expiresAtMs: new Date(res.payment.expiresAt).getTime(),
        });
        abaPopup.open(res.payment.tranId);
        return;
      }
      // Applied now: cheaper, the same, or paid wholly by Credit.
      const applied = modifySplit(res.difference, payWith);
      setOutcome({
        kind: "updated",
        line: modifySummaryLine(applied),
        details: changeDetails(applied),
      });
      globalMutate("/api/customer/bookings");
      globalMutate("/api/customer/me");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Couldn't change that booking.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  // Poll the change's payment while it is being confirmed — the same rules as
  // the booking checkout: `expired` stays claimable (never called a failure),
  // and the screen resolves as soon as the checkout closes.
  useEffect(() => {
    if (!checkout) return;
    // The checkout closed — countdown at 0:00 or a poll reading `expired`,
    // no extra wait (user, 2026-09-29). No screen of its own any more
    // (2026-10-12), as on a new booking: back to the summary with the picks
    // kept (from the start when there are none — a fresh mount from ABA's
    // return URL), with a toast and the error line saying what happened. A
    // payment landing later still becomes credit.
    const resolveTimedOut = () => {
      clearInterval(timer);
      setCheckout(null);
      setResumablePayment(null);
      setStep(picked ? "summary" : "time");
      haptic("medium");
      toast.error(CHANGE_TIMED_OUT);
      setError(CHANGE_TIMED_OUT);
      // A late settlement lands as credit; both lists may be stale.
      globalMutate("/api/customer/bookings");
      globalMutate("/api/customer/me");
    };
    const timer = setInterval(async () => {
      try {
        const res = await customerFetcher<{
          status: string;
          settledAs: string | null;
          amount: number | null;
        }>(`/api/customer/payments/${checkout.tranId}`);
        const amount = checkout.amount || res.amount || 0;
        if (res.status === "confirmed" || res.status === "failed") {
          clearInterval(timer);
          if (res.status === "failed") {
            setError("That payment didn't go through. Try again?");
          } else if (res.settledAs === "credit") {
            setOutcome({ kind: "credited", amount });
          } else {
            setOutcome({
              kind: "updated",
              line: `Paid ${formatCurrency(amount)} by KHQR`,
              details: checkout.details,
            });
          }
          setCheckout(null);
          setResumablePayment(null);
          globalMutate("/api/customer/bookings");
          globalMutate("/api/customer/me");
        } else if (
          isCheckoutClosed(res.status, checkout.expiresAtMs, Date.now())
        ) {
          resolveTimedOut();
        }
      } catch (e) {
        if (isDefinitivePollFailure(e)) {
          clearInterval(timer);
          setError(e.message);
          setCheckout(null);
          setResumablePayment(null);
          return;
        }
        // A blip or dropped poll — keep polling, unless the checkout has
        // closed meanwhile.
        if (isCheckoutClosed(null, checkout.expiresAtMs, Date.now())) {
          resolveTimedOut();
        }
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
    // `picked` only decides where a timeout lands; it can't change while a
    // checkout is being confirmed, so listing it never restarts a live poll.
  }, [checkout, picked]);

  // On mount, look for this booking's open change payment — the same resume
  // hook book-client uses (/api/customer/payments/open). Two uses:
  //  - back from ABA's return URL, the checkout is already being polled but
  //    its expiry and amount are unknown; fill them in for the countdown.
  //  - otherwise, offer it ("Payment in progress") — never a takeover.
  const returnTranId = searchParams.get("tranId");
  useEffect(() => {
    if (resumeAttemptedRef.current) return;
    resumeAttemptedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const res = await customerFetcher<{
          modificationPayment: {
            tranId: string;
            amount: number;
            bookingId: string | null;
            expiresAt: string | null;
          } | null;
        }>("/api/customer/payments/open");
        const open = res.modificationPayment;
        // Only on the booking it belongs to.
        if (cancelled || !open || open.bookingId !== id) return;
        const expiresAtMs = open.expiresAt
          ? new Date(open.expiresAt).getTime()
          : null;
        if (returnTranId) {
          if (open.tranId !== returnTranId) return;
          setCheckout((c) =>
            c && c.tranId === open.tranId
              ? { ...c, amount: c.amount || open.amount, expiresAtMs }
              : c,
          );
          return;
        }
        setResumablePayment({
          tranId: open.tranId,
          amount: open.amount,
          expiresAtMs,
        });
      } catch {
        // Nothing to resume, or a blip looking — the normal screen either way.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, returnTranId]);

  // The offer retires itself when its checkout closes (as book-client).
  useEffect(() => {
    const expiresAtMs = resumablePayment?.expiresAtMs;
    if (expiresAtMs == null) return;
    const timer = setTimeout(
      () => setResumablePayment(null),
      Math.max(0, expiresAtMs - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [resumablePayment?.expiresAtMs]);
  // The offer's countdown (2026-09-29) — same clock as the confirming screen.
  const offerTimeLeft = useTimeLeft(resumablePayment?.expiresAtMs);

  function resumeChangePayment() {
    if (!resumablePayment) return;
    haptic();
    setCheckout({
      tranId: resumablePayment.tranId,
      amount: resumablePayment.amount,
      expiresAtMs: resumablePayment.expiresAtMs,
    });
    setResumablePayment(null);
  }

  /** The confirming screen's exit — back to the wizard without cancelling
   *  the payment, keeping the "Continue" offer (as book-client). Clearing
   *  `checkout` also stops the poll. */
  function dismissConfirming() {
    if (!checkout) return;
    haptic();
    setResumablePayment({
      tranId: checkout.tranId,
      amount: checkout.amount,
      expiresAtMs: checkout.expiresAtMs ?? null,
    });
    setCheckout(null);
  }

  const closeAbaPopup = abaPopup.close;
  useEffect(() => {
    if (!checkout) closeAbaPopup();
  }, [checkout, closeAbaPopup]);

  // An old id here (Back after a change, an old link) opens the replacing
  // booking's modify screen (review fix, 2026-10-16) — the quote and change
  // POSTs use the URL id, and the old row is cancelled. Never while this
  // screen shows the change's outcome, its checkout (ABA popup and payment
  // poll) or a submit in flight, or the "Payment in progress" resume offer: that change is what replaced the id, and
  // the lookup above still finds the new booking for them.
  const redirectTo = modifyRedirectId(
    id,
    data?.replaced,
    !!outcome || !!checkout || submitting || !!resumablePayment,
  );
  useEffect(() => {
    if (redirectTo) router.replace(`/bookings/${redirectTo}/modify`);
  }, [redirectTo, router]);

  // Each step is a full-page view, as in the booking wizard.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [outcome, checkout, step]);

  if (outcome) {
    return <OutcomeScreen outcome={outcome} onHome={() => router.push("/")} />;
  }

  if (checkout) {
    return (
      <div className="relative flex min-h-[70vh] flex-col items-center justify-center px-5 text-center">
        <button
          onClick={dismissConfirming}
          aria-label="Back to change"
          className="card-shadow absolute left-5 top-5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E1DDD3] bg-white"
        >
          <ChevronLeft className="h-4 w-4 text-[#16151F]" />
        </button>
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
          {abaPopup.inApp && !abaPopup.phone
            ? "Scan the QR code with ABA Mobile or any KHQR banking app — your booking changes once ABA confirms."
            : "Finish paying in the ABA checkout — your booking changes once ABA confirms."}
        </p>
        <TimeLeft expiresAtMs={checkout.expiresAtMs} />
        <p className="mt-2 font-mono text-[11px] text-[#8A8598]">
          Ref: {checkout.tranId}
        </p>
      </div>
    );
  }

  if (!data || redirectTo) {
    return <ModifyTimeStepSkeleton onBack={() => router.push("/bookings")} />;
  }

  if (!booking || !current || !selection) {
    return (
      <div>
        <ScreenHeader
          title="MODIFY"
          accent="BOOKING"
          onBack={() => router.push("/bookings")}
        />
        <p className="mx-5 mt-4 text-[12.5px] text-[#6B685F]">
          This booking can&apos;t be found.
        </p>
      </div>
    );
  }

  if (!booking.canModify) {
    return (
      <div>
        <ScreenHeader
          title="MODIFY"
          accent="BOOKING"
          onBack={() => router.push("/bookings")}
        />
        <p className="card-shadow mx-5 mt-4 rounded-2xl border border-[#E1DDD3] bg-white p-4 text-[12.5px] text-[#6B685F]">
          {booking.modifyReason ?? "This booking can't be changed."}
        </p>
      </div>
    );
  }

  const durationReferenceCourt = startTime
    ? courts.find((c) => courtFits(c, startTime, duration))
    : undefined;
  const durationPrice = durationReferenceCourt
    ? courtPrice(durationReferenceCourt)
    : null;
  const contextLine = startTime
    ? `${shortDate(selection.date)} · ${hhmmTo12Hour(startTime)} · ${branchName}`
    : undefined;
  const header =
    step === "time"
      ? { title: "MODIFY", accent: "BOOKING", step: "STEP 1 OF 3" }
      : step === "duration-courts"
        ? { title: "DURATION &", accent: "COURTS", step: "STEP 2 OF 3" }
        : { title: "CHANGE", accent: "SUMMARY", step: "STEP 3 OF 3" };

  return (
    <div>
      <ScreenHeader
        title={header.title}
        accent={header.accent}
        step={header.step}
        eyebrow={step === "duration-courts" ? contextLine : undefined}
        onBack={() => {
          haptic();
          if (step === "time") router.push("/bookings");
          else setStep(step === "summary" ? "duration-courts" : "time");
        }}
      />

      {/* The booking wizard's offer, not a takeover (see book-client). */}
      {resumablePayment ? (
        <section className="mx-5 mt-4 flex items-center justify-between gap-3 rounded-2xl border border-brand-blue bg-[#F3F5FF] px-4 py-3">
          <div className="min-w-0">
            <p className="text-[12.5px] font-bold text-[#16151F]">
              Payment in progress
            </p>
            <p className="truncate text-[11.5px] text-[#6B685F]">
              Change to {booking.no}
              {/* Unknown (0) for a checkout back from ABA's return URL. */}
              {resumablePayment.amount > 0
                ? ` · ${formatCurrency(resumablePayment.amount)}`
                : ""}
              {offerTimeLeft ? ` · ${offerTimeLeft}` : ""}
            </p>
          </div>
          <button
            onClick={resumeChangePayment}
            className="min-h-9 shrink-0 rounded-full bg-brand-blue px-4 text-[11.5px] font-bold uppercase tracking-wide text-white"
          >
            Continue
          </button>
        </section>
      ) : null}

      {step === "time" ? (
        <>
          <section className="px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              Pick a date
            </p>
            {/* Each card on its own layer (2026-10-05): iOS WebKit left the old
              blue paint on part of a card after the selection moved off it. */}
            {days.length === 0 ? <DateStripSkeleton /> : null}
            <div className="flex gap-2 overflow-x-auto pb-1">
              {days.map((day) => {
                const parsed = new Date(`${day}T00:00:00`);
                const isActive = day === selection.date;
                return (
                  <button
                    key={day}
                    onClick={() => pick({ date: day })}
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
            {!availability ? (
              <TimeGridSkeleton />
            ) : allHourBlocks.length === 0 ? (
              <p className="text-[12.5px] text-[#6B685F]">
                No {booking.courtType} courts at this branch.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {allHourBlocks.map((block) => {
                  const isAvailable = availableMarks.has(block);
                  // A kept start time that isn't free on a newly picked date
                  // isn't shown as picked.
                  const isActive = selectedBlock === block && isAvailable;
                  return (
                    <button
                      key={block}
                      onClick={() => pick({ startTime: block })}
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
            <section className="mt-4 px-5">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
                Start time
              </p>
              <div className="flex gap-2">
                {subOptions.map((mark) => (
                  <button
                    key={mark}
                    onClick={() => pick({ startTime: mark })}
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

          <BottomBar>
            <button
              onClick={() => {
                haptic();
                setStep("duration-courts");
              }}
              disabled={!startTime || !availableMarks.has(startTime)}
              className="brand-gradient-bg min-h-11 w-full rounded-2xl text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              Continue
            </button>
          </BottomBar>
        </>
      ) : null}

      {step === "duration-courts" ? (
        <>
          <section className="px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              Select duration
            </p>
            <div className="flex items-center justify-center gap-5">
              <button
                type="button"
                onClick={() => pick({ duration: duration - 30 })}
                disabled={!canDecrease}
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
                {durationPrice != null ? (
                  <span className="block text-[11px] text-[#6B685F]">
                    {formatCurrency(durationPrice)}
                  </span>
                ) : !availability ? (
                  <DurationPriceSkeleton />
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => pick({ duration: duration + 30 })}
                disabled={!canIncrease}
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
            {!availability ? (
              <CourtListSkeleton />
            ) : eligibleCourts.length === 0 ? (
              <p className="mt-2 text-[12.5px] text-[#6B685F]">
                No courts fit that duration — try a shorter block.
              </p>
            ) : (
              <div className="mt-2 space-y-2">
                {eligibleCourts.map((court) => {
                  const isSelected = selectedCourt?.id === court.id;
                  return (
                    <button
                      key={court.id}
                      onClick={() => pick({ courtId: court.id })}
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
                          {court.id === booking.courtId
                            ? "Your current court"
                            : court.courtType.name}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-[13px] font-bold text-[#16151F] tabular-nums">
                          {formatCurrency(courtPrice(court))}
                        </span>
                        <RadioDot selected={isSelected} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
            {same && selectedCourt ? (
              <p className="mt-3 text-[11.5px] text-[#6B685F]">
                That&apos;s your current booking — change the date, time,
                duration or court to continue.
              </p>
            ) : null}
          </section>

          <BottomBar>
            <button
              onClick={() => {
                haptic();
                setStep("summary");
              }}
              disabled={!body}
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              Continue to summary
            </button>
          </BottomBar>
        </>
      ) : null}

      {step === "summary" ? (
        <>
          {/* How to pay goes first (user, 2026-10-16), above the
              summary; only for a change that costs more. */}
          {needsPick && quote ? (
            <PaymentMethodCard
              atTop
              payWith={payWith}
              onPick={(m) => {
                haptic();
                setPayWith(m);
                setCreditShortShown(false);
              }}
              creditBalance={quote.creditBalance}
              showShort={creditShortShown && !creditCovers}
              shortRef={creditShortRef}
            />
          ) : quoteLoading ? (
            <PaymentMethodCardSkeleton />
          ) : null}

          <section
            className={`card-shadow mx-5 space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4 ${(needsPick && quote) || quoteLoading ? "mt-5" : ""}`}
          >
            <SummaryRow label="Booking ID" value={booking.no} />
            <SummaryRow label="Branch" value={branchName} />
            <SummaryRow label="Court" value={selectedCourt?.code ?? "—"} />
            <SummaryRow label="Date & Time" value={whenLine} />
            <SummaryRow
              label="Duration"
              value={formatDurationMinutes(duration)}
            />
            <div className="border-t border-[#E1DDD3] pt-2.5" />
            <SummaryRow
              label="Original Price"
              value={formatCurrency(booking.total)}
            />
            {/* The credit the booking already used, broken out as the admin's
                pricing panel does ("Booking Amount" = total − credit). The
                change is still priced against the full current total — that
                credit stays spent on this booking. */}
            {booking.creditApplied > 0 ? (
              <>
                <SummaryRow
                  label="Credit"
                  value={`−${formatCurrency(booking.creditApplied)}`}
                />
                <SummaryRow
                  label="Paid Amount"
                  value={formatCurrency(
                    Math.round((booking.total - booking.creditApplied) * 100) /
                      100,
                  )}
                />
                <div className="border-t border-[#E1DDD3] pt-2.5" />
              </>
            ) : null}
            {quote ? (
              <>
                {/* The booking's promo applies to the new session too — shown
                    the way the booking detail ticket shows it. */}
                {quote.newDiscountTotal > 0 ? (
                  <>
                    <SummaryRow
                      label="New price"
                      value={formatCurrency(quote.newSubTotal)}
                    />
                    <SummaryRow
                      label={
                        booking.promoCode
                          ? `Promo · ${booking.promoCode}`
                          : "Promo"
                      }
                      value={`−${formatCurrency(quote.newDiscountTotal)}`}
                    />
                  </>
                ) : null}
                <SummaryRow
                  label="New total"
                  value={formatCurrency(quote.newTotal)}
                />
                {priceRows?.rows.map((row) => (
                  <SummaryRow
                    key={row.label}
                    label={row.label}
                    value={row.value}
                    struck={row.struck}
                    hint={row.hint}
                  />
                ))}
                {priceRows?.total ? (
                  <div className="flex items-baseline justify-between gap-3 border-t border-[#E1DDD3] pt-2.5">
                    <span className="text-[13px] font-bold text-[#16151F]">
                      {priceRows.total.label}
                    </span>
                    <span
                      className="text-[22px] text-brand-blue tabular-nums"
                      style={{ fontFamily: "var(--font-display)" }}
                    >
                      {priceRows.total.value}
                    </span>
                  </div>
                ) : null}
              </>
            ) : quoteError ? (
              <p className="text-[12px] text-[#6B685F]">
                {quoteError instanceof Error
                  ? quoteError.message
                  : "Couldn't price that change."}
              </p>
            ) : (
              <ChangePriceSkeleton />
            )}
          </section>

          {error ? (
            <p role="alert" className="mx-5 mt-3 text-[12px] text-danger-text">
              {error}
            </p>
          ) : null}

          <BottomBar>
            <button
              onClick={() => {
                haptic();
                // Same rule as a new booking: Credit only if it covers it all.
                // The line under Credit renders on this update, so scroll on
                // the next frame (as book-client's confirmBooking).
                if (needsPick && payWith === "credits" && !creditCovers) {
                  setCreditShortShown(true);
                  requestAnimationFrame(() =>
                    creditShortRef.current?.scrollIntoView({
                      behavior: "smooth",
                      block: "center",
                    }),
                  );
                  return;
                }
                setConfirmOpen(true);
              }}
              // Also while a change payment is still open (back from the
              // spinner): a second change is refused until it closes, so
              // "Continue" on the banner above is the way on (2026-09-29).
              // A pricier change waits for a payment pick (2026-10-16).
              disabled={
                !quote ||
                submitting ||
                !!resumablePayment ||
                (needsPick && !payWith)
              }
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              {/* Plain "Confirm" here (2026-09-29); the amount is on the
                  summary above and on the sheet's own button. */}
              {submitting ? "Changing…" : "Confirm"}
            </button>
          </BottomBar>

          {confirmOpen && quote && split ? (
            <ConfirmSheet
              question={confirmChangeQuestion(split)}
              confirmLabel={confirmChangeLabel(split)}
              onConfirm={() => {
                setConfirmOpen(false);
                confirmChange();
              }}
              onClose={() => setConfirmOpen(false)}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** The last check before the change goes through — a bottom sheet styled
 *  like TopUpSheet (the Mini App's one overlay pattern). Its confirm tap is
 *  what starts the change, so ABA's checkout still opens from a real tap. */
function ConfirmSheet({
  question,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  question: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const confirmButtonRef = useRef<HTMLButtonElement>(null);

  // Focus the sheet's main action on open, hand focus back on close, and let
  // Escape close it like the backdrop does (desktop Telegram).
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    confirmButtonRef.current?.focus();
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-change-heading"
        className="card-shadow-lg w-full max-w-[430px] rounded-t-3xl border-t border-[#E1DDD3] bg-white px-5 pt-2.5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto h-1 w-10 rounded-full bg-[#E1DDD3]" />
        <h2
          id="confirm-change-heading"
          className="mt-4 inline-block -skew-x-3 text-[22px] leading-none uppercase text-[#16151F]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Confirm <span className="brand-gradient-text">change</span>
        </h2>
        <p className="mt-3 text-[14px] text-[#16151F]">{question}</p>
        <button
          ref={confirmButtonRef}
          onClick={onConfirm}
          className="brand-gradient-bg mt-5 min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white"
        >
          {confirmLabel}
        </button>
        <button
          onClick={onClose}
          className="mt-2 min-h-11 w-full rounded-full border border-[#E1DDD3] bg-white text-[12.5px] font-bold uppercase tracking-wide text-[#16151F]"
        >
          Go back
        </button>
      </div>
    </div>
  );
}

/** The wizard's fixed Continue/Confirm bar, as in the booking flow. The
 *  spacer reserves the space the bar occupies so it never covers the last
 *  row of content. */
function BottomBar({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className="h-24" />
      <div className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
        {children}
      </div>
    </>
  );
}

/** Round 7's radio-dot selection control, as in the booking wizard. */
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

/** The "Booking updated" receipt — the same ticket as a new booking's, with
 *  the money section telling the change's own story: what it cost before,
 *  what it costs now, and how the difference was settled. */
function ChangeTicket({ details }: { details: ChangeDetails }) {
  const { difference, creditApplied, bankDue } = details.payment;
  const newTotal = Math.round((details.previousTotal + difference) * 100) / 100;
  return (
    <BookingTicket
      branch={details.branch}
      court={details.court}
      tag={details.tag}
      date={details.date}
      time={details.time}
      section="Change"
      lineItem={{
        label: `1x Court · ${details.duration}`,
        // The court's new price before the promo, as on a booking's ticket.
        value: (
          <span className="font-bold text-[#16151F]">
            {formatCurrency(Math.round((newTotal + details.discount) * 100) / 100)}
          </span>
        ),
      }}
      bookingNo={details.bookingNo}
      footer={paidWithLabel(changePaidWith(details.payment, details.paidWith))}
      roomy
    >
      {details.discount > 0 ? (
        <TicketRow
          label={details.promoCode ? `Promo · ${details.promoCode}` : "Promo"}
          value={`−${formatCurrency(details.discount)}`}
        />
      ) : null}
      <TicketRow
        label="Previous total"
        value={formatCurrency(details.previousTotal)}
      />
      <TicketRow label="New total" value={formatCurrency(newTotal)} />
      {/* Only for a split: paid wholly by credits, a Credits row above
          "Extra Paid" would read as paying twice. */}
      {difference > 0 && creditApplied > 0 && bankDue > 0 ? (
        <TicketRow
          label="Credits"
          value={`−${formatCurrency(creditApplied)}`}
        />
      ) : null}
      {difference > 0 ? (
        <TicketRow
          label="Extra Paid"
          value={formatCurrency(bankDue > 0 ? bankDue : difference)}
          total
        />
      ) : difference < 0 ? (
        <TicketRow
          label="Refunded to credit"
          value={formatCurrency(-difference)}
          total
        />
      ) : (
        <TicketRow label="No price change" value="" total />
      )}
    </BookingTicket>
  );
}

function OutcomeScreen({
  outcome,
  onHome,
}: {
  outcome: Outcome;
  onHome: () => void;
}) {
  const title =
    outcome.kind === "updated" ? (
      <>
        BOOKING <span className="brand-gradient-text">UPDATED</span>
      </>
    ) : (
      <>
        ADDED TO <span className="brand-gradient-text">CREDIT</span>
      </>
    );
  const text =
    outcome.kind === "updated"
      ? `${outcome.line}. A message with the new details is on its way in Telegram.`
      : `That time was taken before the payment finished, so your booking stays as it was and ${formatCurrency(outcome.amount)} was added to your credit.`;

  // When the ticket is there it says everything the header would, so the
  // header is dropped (user, 2026-09-30). A change resumed from ABA's return
  // URL has no ticket, so it keeps the header as its only confirmation.
  const ticket =
    outcome.kind === "updated" && outcome.details ? outcome.details : null;

  return (
    <div className="flex min-h-screen flex-col justify-center pt-10">
      {ticket ? null : (
        <div className="flex flex-col items-center px-5 text-center">
          <div className="brand-gradient-bg card-shadow-lg flex h-14 w-14 items-center justify-center rounded-full">
            {outcome.kind === "updated" ? (
              <Check className="h-7 w-7 text-white" />
            ) : (
              <Coins className="h-7 w-7 text-white" />
            )}
          </div>
          <h1
            className="mt-5 inline-block -skew-x-3 text-[26px] leading-none uppercase text-[#16151F]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {title}
          </h1>
          <p className="mt-2 text-[13px] text-[#6B685F]">{text}</p>
        </div>
      )}
      {ticket ? <ChangeTicket details={ticket} /> : null}
      <BottomBar>
        <button
          onClick={onHome}
          className="brand-gradient-bg min-h-11 w-full rounded-2xl text-[12.5px] font-bold uppercase tracking-wide text-white"
        >
          Home
        </button>
      </BottomBar>
    </div>
  );
}
