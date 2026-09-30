"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import useSWR, { mutate as globalMutate } from "swr";
import { Check, ChevronLeft, Coins, MapPin, TriangleAlert } from "lucide-react";
import { ScreenHeader } from "../../../_components/screen-header";
import { SummaryRow } from "../../../_components/summary-row";
import { TimeLeft, useTimeLeft } from "../../../_components/time-left";
import { LoadingSpinner } from "../../../_components/loading-spinner";
import { ABA_PAYMENT_OPTION } from "../../../_components/aba-checkout";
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
import {
  checkoutFromReturnUrl,
  confirmChangeLabel,
  confirmChangeQuestion,
  initialModifySelection,
  isSameSession,
  modifyDays,
  modifyPriceRows,
  modifySummaryLine,
  type ModifyQuote,
  type ModifySelection,
} from "../../../_lib/modify-booking";
import { formatBookingWhen } from "../../../_components/booking-card";
import {
  BookingTicket,
  TicketRow,
  ticketDate,
} from "../../../_components/booking-ticket";
import { formatCurrency } from "@/lib/format";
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
  CustomerBranch,
  CustomerProfile,
} from "../../../_lib/types";

const MIN_DURATION_MINUTES = Math.min(...SESSION_DURATIONS_MINUTES);
const MAX_DURATION_MINUTES = Math.max(...SESSION_DURATIONS_MINUTES);

type Quote = ModifyQuote & {
  oldTotal: number;
  newTotal: number;
  /** The booking's promo discount, dropped because it moved branch. */
  discountDropped: boolean;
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
  /** How the change was settled: `difference` > 0 was paid (credits first,
   *  then `bankDue` by ABA), < 0 went back to credit, 0 cost nothing. */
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
  | { kind: "credited"; amount: number }
  /** The checkout closed with nothing settled (`isCheckoutClosed`). The
   *  booking was never touched (a change applies only once paid), so it
   *  stands as it was — nothing here says the payment failed. */
  | { kind: "unconfirmed"; tranId: string; amount: number };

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
 * Change a Mini App booking (2026-09-26): branch, date, start, duration or
 * court — same sport. The server quotes the difference; a pricier change
 * takes credit first and the rest through ABA's KHQR sheet, and is applied
 * once paid.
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

  const { data } = useSWR<{ bookings: CustomerBooking[] }>(
    "/api/customer/bookings",
    customerFetcher,
  );
  const booking = data?.bookings.find((b) => b.id === id) ?? null;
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
  // Starts as the booking's own branch; the court the customer then picks is
  // what actually moves it (the server takes the branch from the court).
  const [pickedBranchId, setPickedBranchId] = useState<string | null>(null);
  const branchId = pickedBranchId ?? booking?.branchId ?? null;
  const { data: branchesData } = useSWR<{ branches: CustomerBranch[] }>(
    "/api/customer/branches",
    customerFetcher,
  );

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

  const branchName =
    branchesData?.branches.find((b) => b.id === branchId)?.name ??
    (booking ? booking.branchName : "");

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

  /** Another branch has other courts, so the court pick starts over there;
   *  date, time and duration carry across. */
  function pickBranch(id: string) {
    if (!selection || id === branchId) return;
    haptic();
    setError(null);
    setPickedBranchId(id);
    setPicked({
      ...selection,
      courtId: id === booking?.branchId && current ? current.courtId : "",
    });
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
  const { data: me } = useSWR<{ customer: CustomerProfile }>(
    "/api/customer/me",
    customerFetcher,
  );
  const priceRows = quote
    ? modifyPriceRows(quote, me?.customer.creditBalance)
    : null;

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
      });

      if (res.status === "pending") {
        setCheckout({
          tranId: res.payment.tranId,
          amount: res.bankDue,
          // The pending response only carries the bank half; the rest of the
          // split is the quote the customer just confirmed against.
          details: changeDetails({
            difference: quote?.difference ?? res.bankDue,
            creditApplied: quote?.creditApplied ?? 0,
            bankDue: res.bankDue,
          }),
          expiresAtMs: new Date(res.payment.expiresAt).getTime(),
        });
        abaPopup.open(res.payment.tranId);
        return;
      }
      setOutcome({
        kind: "updated",
        line: modifySummaryLine({
          difference: res.difference,
          creditApplied: res.creditApplied,
          bankDue: 0,
        }),
        details: changeDetails({
          difference: res.difference,
          creditApplied: res.creditApplied,
          bankDue: 0,
        }),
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
    // "Couldn't confirm" the moment the checkout closes — countdown at 0:00
    // or a poll reading `expired`, no extra wait (user, 2026-09-29). A
    // payment landing later still becomes credit.
    const resolveUnconfirmed = (amount: number) => {
      clearInterval(timer);
      setOutcome({ kind: "unconfirmed", tranId: checkout.tranId, amount });
      setCheckout(null);
      setResumablePayment(null);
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
          resolveUnconfirmed(amount);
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
          resolveUnconfirmed(checkout.amount);
        }
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [checkout]);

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

  // Each step is a full-page view, as in the booking wizard.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [outcome, checkout, step]);

  if (outcome) {
    return (
      <OutcomeScreen
        outcome={outcome}
        // A checkout resumed from ABA's return URL has no captured details;
        // the bookings list still knows the number.
        bookingNo={booking?.no ?? null}
        onDone={() => router.push("/bookings")}
        onTryAgain={() => {
          setOutcome(null);
          setError(null);
          // Back to the summary when the picks are still here, otherwise
          // from the start (a fresh mount from the return URL has none).
          setStep(picked ? "summary" : "time");
        }}
      />
    );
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

  if (!data) return <LoadingSpinner />;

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
              Branch
            </p>
            {!branchesData ? (
              <p className="text-[12.5px] text-[#6B685F]">Loading…</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {branchesData.branches.map((branch) => (
                  <button
                    key={branch.id}
                    onClick={() => pickBranch(branch.id)}
                    aria-pressed={branchId === branch.id}
                    className={`card-shadow inline-flex min-h-11 items-center gap-1.5 rounded-2xl border px-4 text-[12.5px] font-bold ${
                      branchId === branch.id
                        ? "border-brand-blue bg-brand-blue text-white"
                        : "border-[#E1DDD3] bg-white text-[#16151F]"
                    }`}
                  >
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                    {branch.name}
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="mt-4 px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              Pick a date
            </p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {days.map((day) => {
                const parsed = new Date(`${day}T00:00:00`);
                const isActive = day === selection.date;
                return (
                  <button
                    key={day}
                    onClick={() => pick({ date: day })}
                    className={`w-14 shrink-0 rounded-2xl border py-2 text-center ${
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
              <p className="text-[12.5px] text-[#6B685F]">Loading…</p>
            ) : allHourBlocks.length === 0 ? (
              <p className="text-[12.5px] text-[#6B685F]">
                No {booking.courtType} courts at this branch — pick another
                branch.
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
            {eligibleCourts.length === 0 ? (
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
          <section className="card-shadow mx-5 space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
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
              label="Current total"
              value={formatCurrency(booking.total)}
            />
            {quote ? (
              <>
                <SummaryRow
                  label="New total"
                  value={formatCurrency(quote.newTotal)}
                />
                {quote.discountDropped ? (
                  <SummaryRow
                    label="Promo code"
                    value="Not valid at this branch"
                  />
                ) : null}
                {priceRows?.rows.map((row) => (
                  <SummaryRow
                    key={row.label}
                    label={row.label}
                    value={row.value}
                    struck={row.struck}
                    hint={row.hint}
                  />
                ))}
                <div className="flex items-baseline justify-between gap-3 border-t border-[#E1DDD3] pt-2.5">
                  <span className="text-[13px] font-bold text-[#16151F]">
                    {priceRows?.total.label}
                  </span>
                  <span
                    className="text-[22px] text-brand-blue tabular-nums"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    {priceRows?.total.value}
                  </span>
                </div>
              </>
            ) : (
              <p className="text-[12px] text-[#6B685F]">
                {quoteError
                  ? quoteError instanceof Error
                    ? quoteError.message
                    : "Couldn't price that change."
                  : "Working out the price…"}
              </p>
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
                setConfirmOpen(true);
              }}
              // Also while a change payment is still open (back from the
              // spinner): a second change is refused until it closes, so
              // "Continue" on the banner above is the way on (2026-09-29).
              disabled={!quote || submitting || !!resumablePayment}
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              {/* Plain "Confirm" here (2026-09-29); the amount is on the
                  summary above and on the sheet's own button. */}
              {submitting ? "Changing…" : "Confirm"}
            </button>
          </BottomBar>

          {confirmOpen && quote ? (
            <ConfirmSheet
              question={confirmChangeQuestion(quote)}
              confirmLabel={confirmChangeLabel(quote)}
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
  const footer =
    difference > 0
      ? bankDue > 0
        ? "Paid via ABA PayWay"
        : "Paid with Credits"
      : difference < 0
        ? "Refunded to Credits"
        : null;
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
        value: (
          <span className="font-bold text-[#16151F]">
            {formatCurrency(newTotal)}
          </span>
        ),
      }}
      bookingNo={details.bookingNo}
      footer={footer}
    >
      <TicketRow
        label="Previous total"
        value={formatCurrency(details.previousTotal)}
      />
      <TicketRow label="New total" value={formatCurrency(newTotal)} />
      {/* Only for a split: paid wholly by credits, the footer already says so
          and a Credits row above "Extra Paid" would read as paying twice. */}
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
  bookingNo,
  onDone,
  onTryAgain,
}: {
  outcome: Outcome;
  bookingNo: string | null;
  onDone: () => void;
  onTryAgain: () => void;
}) {
  // The payment expired and the grace window ran out — the same screen as
  // book-client's "unconfirmed" step, so both flows read alike. NOT an error:
  // it may still settle via the push-back webhook, as credit. Unlike a new
  // booking nothing was released — a change applies only once paid, so the
  // booking still holds its original session.
  if (outcome.kind === "unconfirmed") {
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
            We didn&apos;t hear back from the bank in time, so your booking
            wasn&apos;t changed — it stays as it was. If your payment did go
            through, it will arrive as credit on your balance — nothing is lost.
          </p>
        </div>

        <div className="card-shadow mx-5 mt-6 space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
          <SummaryRow label="Booking" value={bookingNo ?? "—"} />
          <SummaryRow label="Amount" value={formatCurrency(outcome.amount)} />
          <SummaryRow label="Ref" value={outcome.tranId} />
        </div>

        <div className="mt-6 space-y-3 px-5 pb-4">
          <button
            onClick={onTryAgain}
            className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase text-white"
          >
            Try the change again
          </button>
          <button
            onClick={onDone}
            className="min-h-11 w-full rounded-full border border-[#E1DDD3] bg-white text-[12.5px] font-bold uppercase text-[#16151F]"
          >
            View my bookings
          </button>
        </div>
      </div>
    );
  }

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
    <div className="flex min-h-screen flex-col justify-center py-10">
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
      <div className="mt-6 px-5 pb-4">
        <button
          onClick={onDone}
          className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase text-white"
        >
          My bookings
        </button>
      </div>
    </div>
  );
}
