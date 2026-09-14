"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR, { mutate as globalMutate } from "swr";
import { Check, CreditCard, MapPin, QrCode } from "lucide-react";
import { ScreenHeader } from "../_components/screen-header";
import { LoadingSpinner } from "../_components/loading-spinner";
import { useClientToday } from "../_lib/use-client-today";
import { haptic } from "../_lib/telegram";
import { customerFetcher, customerPost } from "../_lib/api";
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

type Step = "court" | "duration-courts" | "payment" | "booked";

const MIN_DURATION_MINUTES = Math.min(...SESSION_DURATIONS_MINUTES);
const MAX_DURATION_MINUTES = Math.max(...SESSION_DURATIONS_MINUTES);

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

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[13px]">
      <span className="text-[#6B685F]">{label}</span>
      <span className="text-right font-bold text-[#16151F]">{value}</span>
    </div>
  );
}

/**
 * The booking wizard, in the 3-step structure docs/DESIGN.md's Customer
 * Design System locks in: Book a Court → Duration & Courts → Payment Method,
 * then Booked. Reads real data from /api/customer/* and submits through
 * POST /api/customer/bookings — one court per booking (the real API doesn't
 * support multi-court), credits-only payment (KHQR/ABA has no backend yet).
 */
export function BookClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const presetCourtTypeId = searchParams.get("courtTypeId");
  const presetBranchId = searchParams.get("branchId");

  const [step, setStep] = useState<Step>("court");

  const today = useClientToday();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const days = useMemo(() => (today ? daysFrom(today, 7) : []), [today]);
  const date = selectedDate ?? today;

  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(
    presetBranchId,
  );
  const [courtTypeId, setCourtTypeId] = useState<string | null>(
    presetCourtTypeId,
  );
  const [startTime, setStartTime] = useState<string | null>(null);
  const [duration, setDuration] = useState(60);
  const [courtId, setCourtId] = useState<string | null>(null);

  const [paymentMethod, setPaymentMethod] = useState<"credits" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [promoInput, setPromoInput] = useState("");
  const [applyingPromo, setApplyingPromo] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  // Drives the bottom spacer only (see `revealPromoField`), never the Confirm
  // bar itself — moving a live tap target out from under a finger mid-tap is
  // how the APPLY button would start missing.
  const [promoFocused, setPromoFocused] = useState(false);
  // Set only by a successful APPLY. `discount` is the server's number, never one
  // computed in the browser, and `key` records the selection it was quoted
  // against so a stale quote can be spotted rather than trusted.
  const [promo, setPromo] = useState<{
    code: string;
    discount: number;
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
  } | null>(null);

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
  const selectionKey = [courtId, startTime, duration, date, activeBranchId, activeCourtTypeId].join("|");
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

  function pickBranch(id: string) {
    haptic();
    setSelectedBranchId(id);
    setCourtTypeId(null);
    setStartTime(null);
    setCourtId(null);
  }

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
      const quote = await customerPost<{ discount: number; coupon: { redeemCode: string } | null }>(
        "/api/customer/coupons/apply",
        { ...selection, redeemCode: code },
      );
      if (!quote.coupon) return;
      setPromo({ code: quote.coupon.redeemCode, discount: quote.discount, key: selectionKey });
      setPromoInput(quote.coupon.redeemCode);
    } catch (e) {
      setPromoError(e instanceof Error ? e.message : "Couldn't apply that code.");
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

  async function confirmBooking() {
    const selection = selectionBody();
    if (!selection || !selectedCourt) return;
    setSubmitting(true);
    setError(null);
    try {
      const { booking } = await customerPost<{
        booking: { id: string; no: string };
      }>("/api/customer/bookings", {
        ...selection,
        ...(appliedPromo ? { redeemCode: appliedPromo.code } : {}),
      });
      setReceipt({ bookingNo: booking.no, court: selectedCourt.code, total: payable });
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
    setPaymentMethod(null);
    setReceipt(null);
    setError(null);
    setPromo(null);
    setPromoInput("");
    setPromoError(null);
  }

  if (!me || !venue) return <LoadingSpinner />;

  if (step === "booked" && receipt) {
    return (
      <div className="flex min-h-screen flex-col justify-center py-10">
        <div className="flex flex-col items-center px-5 text-center">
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
        </div>

        <div className="card-shadow mx-5 mt-6 space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
          <SummaryRow label="Booking ID" value={receipt.bookingNo} />
          <SummaryRow label="Branch" value={branchName} />
          <SummaryRow label="Court" value={receipt.court} />
          <SummaryRow
            label="Date & Time"
            value={
              date && startTime ? `${date} · ${hhmmTo12Hour(startTime)}` : "—"
            }
          />
          <SummaryRow
            label="Duration"
            value={formatDurationMinutes(duration)}
          />
          <SummaryRow
            label="Paid"
            value={`$${receipt.total.toFixed(2)} (Credits)`}
          />
        </div>

        <div className="mt-6 flex gap-2 px-5 pb-4">
          <button
            onClick={() => router.push("/bookings")}
            className="min-h-11 flex-1 uppercase rounded-full border border-[#E1DDD3] bg-white text-[12.5px] font-bold text-[#16151F]"
          >
            View booking
          </button>
          <button
            onClick={bookAnother}
            className="brand-gradient-bg min-h-11 flex-1 rounded-full text-[12.5px] font-bold uppercase text-white"
          >
            Book another
          </button>
        </div>
      </div>
    );
  }

  // Reference: docs/screens "05 - Processing" — a bare full-page state (no
  // header) shown while confirmBooking() is in flight, before it resolves
  // into "booked" or falls back to the payment step with an error. Skips the
  // reference's "Ref: ABA-…" pill — that's a gateway reference number from the
  // ABA flow we don't have; credits settle instantly with no such code.
  if (step === "payment" && submitting) {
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
          Hang tight — we&apos;re confirming your credits payment. This usually
          takes a few seconds.
        </p>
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
              ? "PAYMENT"
              : undefined
        }
        accent={
          step === "court"
            ? undefined
            : step === "duration-courts"
              ? "COURTS"
              : "METHOD"
        }
        step={
          step === "court"
            ? "BOOK A COURT"
            : step === "duration-courts"
              ? "STEP 2 OF 3"
              : "STEP 3 OF 3"
        }
        eyebrow={step === "court" ? undefined : contextLine}
        onBack={
          step === "court"
            ? () => router.push("/")
            : () =>
                setStep(
                  step === "duration-courts" ? "court" : "duration-courts",
                )
        }
      />

      {step === "court" ? (
        <>
          <section className="px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              Choose a branch
            </p>
            {!branches ? (
              <p className="text-[12.5px] text-[#6B685F]">Loading…</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {branches.branches.map((branch) => (
                  <button
                    key={branch.id}
                    onClick={() => pickBranch(branch.id)}
                    className={`card-shadow inline-flex min-h-11 items-center gap-1.5 rounded-2xl border px-4 text-[12.5px] font-bold ${
                      activeBranchId === branch.id
                        ? "border-brand-blue bg-brand-blue text-white"
                        : "border-[#E1DDD3] bg-white text-[#16151F]"
                    }`}
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    {branch.name}
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="mt-4 px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              Court type
            </p>
            {!availability ? (
              <p className="text-[12.5px] text-[#6B685F]">Loading…</p>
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
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="23"
                        height="23"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="lucide lucide-bat-ball-icon lucide-bat-ball"
                      >
                        <circle cx="18" cy="18" r="4" />
                        <path d="m4 8 10 10" />
                        <path d="M20.8 15.2c1.9-3.4 1.4-7.7-1.4-10.6-3.5-3.5-9.1-3.5-12.5 0-4.7 4.7-5.1 6.9-1.4 11.1l-2.9 2.9c-.8.8-.8 2 0 2.8.8.8 2 .8 2.8 0l2.9-2.9c2.6 2.3 4.5 3 6.6 2.1" />
                      </svg>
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
            <div className="flex gap-2 overflow-x-auto pb-1">
              {days.map((day) => {
                const parsed = new Date(`${day}T00:00:00`);
                const isActive = day === date;
                return (
                  <button
                    key={day}
                    onClick={() => pickDate(day)}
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
            {!date || !activeCourtTypeId || !availability ? (
              <p className="text-[12.5px] text-[#6B685F]">Loading…</p>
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

          <div className="sticky bottom-0 z-20 mt-6 border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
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
                        ${price.toFixed(2)}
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
                {durationPrice != null ? (
                  <span className="block text-[11px] text-[#6B685F]">
                    ${durationPrice.toFixed(2)}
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
            {eligibleCourts.length === 0 ? (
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
                          ${courtTotal(court).toFixed(2)}
                        </span>
                        <RadioDot selected={isSelected} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <div className="sticky bottom-0 z-20 mt-6 border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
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
              Payment method
            </p>
            <div className="space-y-2">
              <button
                onClick={() => {
                  haptic();
                  setPaymentMethod((current) =>
                    current === "credits" ? null : "credits",
                  );
                }}
                className={`card-shadow w-full rounded-2xl border p-3.5 text-left ${
                  paymentMethod === "credits"
                    ? "border-brand-blue bg-[#F3F5FF]"
                    : "border-[#E1DDD3] bg-white"
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF1FC]">
                    <CreditCard className="h-4.5 w-4.5 text-brand-blue" />
                  </span>
                  <div className="flex-1">
                    <span className="text-[13.5px] font-bold text-[#16151F]">
                      Credits
                    </span>
                    <p className="text-[11.5px] text-[#6B685F]">
                      Balance: ${me.customer.creditBalance.toFixed(2)}
                    </p>
                  </div>
                  <RadioDot selected={paymentMethod === "credits"} />
                </div>
                <div className="my-2.5 border-t border-[#E1DDD3]" />
                <p className="text-[11px] text-[#8A8598]">
                  Covers this ${payable.toFixed(2)} booking — $
                  {Math.max(0, me.customer.creditBalance - payable).toFixed(2)}{" "}
                  left after
                </p>
              </button>

              <div className="card-shadow w-full rounded-2xl border border-[#E1DDD3] bg-white p-3.5 text-left opacity-50">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF1FC]">
                    <QrCode className="h-4.5 w-4.5 text-brand-blue" />
                  </span>
                  <div className="flex-1">
                    <span className="text-[13.5px] font-bold text-[#16151F]">
                      KHQR / Bank
                    </span>
                    <p className="text-[11.5px] text-[#6B685F]">Coming soon</p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="mt-5 px-5">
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
                disabled={applyingPromo || (!appliedPromo && !promoInput.trim())}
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

          <section className="mt-5 px-5">
            <div className="card-shadow space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
              {selectedCourt ? (
                <SummaryRow
                  label={`${selectedCourt.courtType.name} ${selectedCourt.code} · ${formatDurationMinutes(duration)}`}
                  value={`$${total.toFixed(2)}`}
                />
              ) : null}
              {/* Always shown, "—" until a code is applied — the reference keeps
               *  the line in place so the total's makeup doesn't shift around. */}
              <SummaryRow
                label={appliedPromo ? `Promo discount (${appliedPromo.code})` : "Promo discount"}
                value={discount > 0 ? `−$${discount.toFixed(2)}` : "—"}
              />
              <SummaryRow label="Branch" value={branchName} />
              <div className="flex items-baseline justify-between border-t border-[#E1DDD3] pt-2.5">
                <span className="text-[13px] font-bold text-[#16151F]">
                  Total
                </span>
                <span
                  className="text-[22px] text-brand-blue"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  ${payable.toFixed(2)}
                </span>
              </div>
            </div>
          </section>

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
              disabled={
                !selectedCourt ||
                !paymentMethod ||
                me.customer.creditBalance < payable
              }
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              Confirm booking
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
