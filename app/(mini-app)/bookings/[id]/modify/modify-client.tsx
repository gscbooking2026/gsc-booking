"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import useSWR, { mutate as globalMutate } from "swr";
import { Check, Coins, MapPin } from "lucide-react";
import { ScreenHeader } from "../../../_components/screen-header";
import { SummaryRow } from "../../../_components/summary-row";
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
  hasExhaustedExpiredGrace,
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
const POLL_INTERVAL_MS = 1000;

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
  when: string;
  duration: string;
};

/** The ABA payment for a pricier change, while it is being confirmed. */
type ChangeCheckout = {
  tranId: string;
  amount: number;
  details?: ChangeDetails;
};

/** The same three steps as a new booking (user, 2026-09-26). */
type Step = "time" | "duration-courts" | "summary";

type Outcome =
  | { kind: "updated"; line: string; details?: ChangeDetails }
  | { kind: "credited"; amount: number }
  | { kind: "unconfirmed"; tranId: string };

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
  const [stillConfirming, setStillConfirming] = useState(false);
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

  function changeDetails(): ChangeDetails | undefined {
    if (!booking || !selectedCourt) return undefined;
    return {
      bookingNo: booking.no,
      branch: branchName,
      court: selectedCourt.code,
      when: whenLine,
      duration: formatDurationMinutes(duration),
    };
  }

  async function confirmChange() {
    if (!body) return;
    haptic("medium");
    setSubmitting(true);
    setError(null);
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
          details: changeDetails(),
        });
        setStillConfirming(false);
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
        details: changeDetails(),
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
  // the booking checkout: `expired` stays claimable, so it is waited out for a
  // grace window rather than called a failure.
  useEffect(() => {
    if (!checkout) return;
    let expiredAt: number | null = null;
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
          setStillConfirming(false);
          globalMutate("/api/customer/bookings");
          globalMutate("/api/customer/me");
        } else if (res.status === "expired") {
          expiredAt ??= Date.now();
          if (hasExhaustedExpiredGrace(expiredAt, Date.now())) {
            clearInterval(timer);
            setOutcome({ kind: "unconfirmed", tranId: checkout.tranId });
            setCheckout(null);
            setStillConfirming(false);
            return;
          }
          setStillConfirming(true);
        }
      } catch (e) {
        if (isDefinitivePollFailure(e)) {
          clearInterval(timer);
          setError(e.message);
          setCheckout(null);
          setStillConfirming(false);
        }
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [checkout]);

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
        onDone={() => router.push("/bookings")}
      />
    );
  }

  if (checkout) {
    return (
      <div className="flex min-h-[70vh] flex-col items-center justify-center px-5 text-center">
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
          {stillConfirming
            ? "This is taking longer than usual — we're still confirming with the bank. This screen updates by itself."
            : abaPopup.inApp && !abaPopup.phone
              ? "Scan the QR code with ABA Mobile or any KHQR banking app — your booking changes once ABA confirms."
              : "Finish paying in the ABA checkout — your booking changes once ABA confirms."}
        </p>
        <p className="mt-4 font-mono text-[11px] text-[#8A8598]">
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
              disabled={!quote || submitting}
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              {submitting ? "Changing…" : confirmChangeLabel(quote)}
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

function OutcomeScreen({
  outcome,
  onDone,
}: {
  outcome: Outcome;
  onDone: () => void;
}) {
  const title =
    outcome.kind === "updated" ? (
      <>
        BOOKING <span className="brand-gradient-text">UPDATED</span>
      </>
    ) : outcome.kind === "credited" ? (
      <>
        ADDED TO <span className="brand-gradient-text">CREDIT</span>
      </>
    ) : (
      <>
        STILL <span className="brand-gradient-text">CONFIRMING</span>
      </>
    );
  const text =
    outcome.kind === "updated"
      ? `${outcome.line}. A message with the new details is on its way in Telegram.`
      : outcome.kind === "credited"
        ? `That time was taken before the payment finished, so your booking stays as it was and ${formatCurrency(outcome.amount)} was added to your credit.`
        : `We couldn't confirm the payment yet. Your booking hasn't changed; if the payment went through, it will show up as credit. Ref: ${outcome.tranId}`;

  return (
    <div className="flex min-h-screen flex-col justify-center py-10">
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
      {outcome.kind === "updated" && outcome.details ? (
        <div className="card-shadow mx-5 mt-6 space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
          <SummaryRow label="Booking ID" value={outcome.details.bookingNo} />
          <SummaryRow label="Branch" value={outcome.details.branch} />
          <SummaryRow label="Court" value={outcome.details.court} />
          <SummaryRow label="Date & Time" value={outcome.details.when} />
          <SummaryRow label="Duration" value={outcome.details.duration} />
        </div>
      ) : null}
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
