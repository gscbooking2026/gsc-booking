"use client";

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, CreditCard, MapPin, QrCode } from "lucide-react";
import { ScreenHeader } from "../_components/screen-header";
import { useClientToday } from "../_lib/use-client-today";
import { haptic } from "../_lib/telegram";
import {
  getMockAvailability,
  MOCK_CUSTOMER,
  MOCK_VENUE,
} from "../_lib/mock-data";
import {
  SESSION_DURATIONS_MINUTES,
  floorToHour,
  formatDurationMinutes,
  halfHoursFromStart,
  hhmmTo12Hour,
  hhmmToMinutes,
  minutesToHHMM,
} from "@/lib/time";
import type { AvailableCourt } from "../_lib/types";

type Step = "court" | "duration-courts" | "payment" | "processing" | "booked";

// Client-side only — there is no customer-facing coupon endpoint yet, so this
// mirrors the flow doc's own example code rather than validating against the
// real Coupon table (docs/DESIGN.md → Customer Design System, mocking note).
const DEMO_PROMO_CODE = "GSC2";
const DEMO_PROMO_DISCOUNT = 2;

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
 * then Processing (KHQR only) → Booked. Mock-data pass (docs/DESIGN.md →
 * Customer Design System) — reads from `_lib/mock-data.ts` instead of
 * /api/customer/*, and booking submission is a local, simulated confirm.
 * Swap back to the real endpoints once the visuals are settled.
 */
export function BookClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const presetCourtTypeId = searchParams.get("courtTypeId");

  const [step, setStep] = useState<Step>("court");

  const today = useClientToday();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const days = useMemo(() => (today ? daysFrom(today, 7) : []), [today]);
  const date = selectedDate ?? today;

  const [courtTypeId, setCourtTypeId] = useState<string | null>(
    presetCourtTypeId,
  );
  const [startTime, setStartTime] = useState<string | null>(null);
  const [duration, setDuration] = useState(60);
  const [courtIds, setCourtIds] = useState<string[]>([]);

  const [paymentMethod, setPaymentMethod] = useState<"credits" | "khqr">(
    "credits",
  );
  const [promoInput, setPromoInput] = useState("");
  const [promoApplied, setPromoApplied] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    bookingNos: string[];
    courts: string[];
    total: number;
  } | null>(null);

  const venue = MOCK_VENUE;
  const availability = useMemo(() => getMockAvailability(), []);
  const courtTypes = availability.courtTypes;
  // Nothing picked yet defaults to the first sport, derived during render
  // rather than an effect + setState (no state to "correct" here).
  const activeCourtTypeId = courtTypeId ?? courtTypes[0]?.id ?? null;
  const activeCourtTypeName =
    courtTypes.find((t) => t.id === activeCourtTypeId)?.name ?? "";

  // Filtered to the chosen sport — the source for time/duration/court eligibility.
  const courts = useMemo(
    () =>
      availability.courts.filter((c) => c.courtType.id === activeCourtTypeId),
    [availability, activeCourtTypeId],
  );

  const availableMarks = useMemo(() => {
    const set = new Set<string>();
    for (const court of courts) {
      for (const hour of court.hours) if (hour.available) set.add(hour.hour);
    }
    return set;
  }, [courts]);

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
  const selectedCourts = eligibleCourts.filter((c) => courtIds.includes(c.id));

  function courtTotal(court: AvailableCourt) {
    if (!startTime) return 0;
    return halfHoursFromStart(startTime, duration).reduce(
      (sum, mark) =>
        sum +
        Number(court.hours.find((h) => h.hour === mark)?.fullCourtRate ?? 0),
      0,
    );
  }

  const subtotal = selectedCourts.reduce((sum, c) => sum + courtTotal(c), 0);
  const discount = promoApplied ? Math.min(DEMO_PROMO_DISCOUNT, subtotal) : 0;
  const total = subtotal - discount;

  const branchName = venue.branch.name;
  const contextLine =
    date && startTime
      ? `${new Date(`${date}T00:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} · ${hhmmTo12Hour(startTime)} · ${branchName}`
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
    setCourtIds([]);
  }

  function pickHourBlock(block: string) {
    if (!availableMarks.has(block)) return;
    haptic();
    const halfHour = minutesToHHMM(hhmmToMinutes(block) + 30);
    const options = [block, halfHour].filter((mark) =>
      availableMarks.has(mark),
    );
    setStartTime(options[0] ?? null);
    setCourtIds([]);
  }

  function pickDuration(minutes: number) {
    haptic();
    setDuration(minutes);
    setCourtIds([]);
  }

  function toggleCourt(id: string) {
    haptic();
    setCourtIds((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id],
    );
  }

  function applyPromo() {
    haptic();
    if (promoInput.trim().toUpperCase() === DEMO_PROMO_CODE) {
      setPromoApplied(true);
      setPromoError(null);
    } else {
      setPromoApplied(false);
      setPromoError("That code isn't valid.");
    }
  }

  async function confirmBooking() {
    if (!date || !startTime || selectedCourts.length === 0) return;
    setSubmitting(true);
    setError(null);
    // Mock-data pass — no network call, just a brief simulated delay so
    // "Confirming…" reads as real before the receipt appears.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const bookingNos = selectedCourts.map(
      (_, i) => `CS-0007${(13 + i).toString().padStart(2, "0")}`,
    );
    setReceipt({
      bookingNos,
      courts: selectedCourts.map((c) => c.code),
      total,
    });
    setSubmitting(false);
    if (paymentMethod === "khqr") {
      setStep("processing");
      setTimeout(() => setStep("booked"), 2400);
    } else {
      setStep("booked");
    }
  }

  function bookAnother() {
    setStep("court");
    setStartTime(null);
    setCourtIds([]);
    setPromoInput("");
    setPromoApplied(false);
    setPromoError(null);
    setReceipt(null);
    setError(null);
  }

  if (step === "processing") {
    return (
      <div className="flex min-h-[70vh] flex-col items-center justify-center px-8 text-center">
        <div className="h-16 w-16 animate-spin rounded-full border-[5px] border-[#E5E3F5] border-t-brand-blue" />
        <h1
          className="mt-6 inline-block -skew-x-3 text-[22px] leading-tight uppercase text-[#16151F]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          CONFIRMING YOUR <span className="brand-gradient-text">PAYMENT</span>
        </h1>
        <p className="mt-2 text-[13px] text-[#6B685F]">
          Hang tight — we&apos;re verifying your ABA payment. This usually takes
          a few seconds.
        </p>
        {receipt?.bookingNos[0] ? (
          <p className="card-shadow mt-4 rounded-full border border-[#E1DDD3] bg-white px-4 py-2 text-[11px] text-[#8A8598]">
            Ref: ABA-{receipt.bookingNos[0].replace("CS-", "")}
          </p>
        ) : null}
      </div>
    );
  }

  if (step === "booked" && receipt) {
    return (
      <div>
        <div className="flex flex-col items-center px-5 pt-10 text-center">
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
            A confirmation has been sent to your Telegram. See you on the court.
          </p>
        </div>

        <div className="card-shadow mx-5 mt-6 space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
          <SummaryRow
            label="Booking ID"
            value={receipt.bookingNos.join(", ")}
          />
          <SummaryRow label="Branch" value={branchName} />
          <SummaryRow label="Court" value={receipt.courts.join(", ")} />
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
            value={`$${receipt.total.toFixed(2)} (${paymentMethod === "credits" ? "Credits" : "KHQR"})`}
          />
        </div>

        <div className="mt-6 flex gap-2 px-5 pb-4">
          <button
            onClick={() => router.push("/bookings")}
            className="min-h-11 flex-1 rounded-full border border-[#E1DDD3] bg-white text-[12.5px] font-bold text-[#16151F]"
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

  return (
    <div>
      <ScreenHeader
        title={
          step === "court"
            ? activeCourtTypeName.toUpperCase()
            : step === "duration-courts"
              ? "DURATION &"
              : "PAYMENT"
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
              : step === "payment"
                ? "STEP 3 OF 3"
                : undefined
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
              Court type
            </p>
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
              Choose a branch
            </p>
            <div className="card-shadow inline-flex min-h-11 items-center gap-1.5 rounded-2xl border border-brand-blue bg-brand-blue text-white px-4 text-[12.5px] font-bold ">
              <MapPin className="h-3.5 w-3.5" />
              {branchName}
            </div>
          </section>

          <section className="mt-4 px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              Choose a time
            </p>
            {!date || !activeCourtTypeId ? (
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
            <section className="mt-4 px-5">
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
                      setCourtIds([]);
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
                Choose courts
              </p>
              <p className="text-[11.5px] font-bold text-brand-blue">
                {selectedCourts.length === 0
                  ? "None selected"
                  : selectedCourts.map((c) => c.code).join(", ")}
              </p>
            </div>
            {eligibleCourts.length === 0 ? (
              <p className="mt-2 text-[12.5px] text-[#6B685F]">
                No courts fit that duration — try a shorter block.
              </p>
            ) : (
              <div className="mt-2 space-y-2">
                {eligibleCourts.map((court) => {
                  const isSelected = courtIds.includes(court.id);
                  return (
                    <button
                      key={court.id}
                      onClick={() => toggleCourt(court.id)}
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
              disabled={courtIds.length === 0}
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
                onClick={() => setPaymentMethod("credits")}
                className={`card-shadow w-full rounded-2xl border bg-white p-3.5 text-left ${
                  paymentMethod === "credits"
                    ? "border-brand-blue bg-[#F3F5FF]"
                    : "border-[#E1DDD3]"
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
                      Balance: ${MOCK_CUSTOMER.creditBalance.toFixed(2)}
                    </p>
                  </div>
                  <RadioDot selected={paymentMethod === "credits"} />
                </div>
                {paymentMethod === "credits" ? (
                  <>
                    <div className="my-2.5 border-t border-[#E1DDD3]" />
                    <p className="text-[11px] text-[#8A8598]">
                      Covers this ${total.toFixed(2)} booking — $
                      {Math.max(0, MOCK_CUSTOMER.creditBalance - total).toFixed(
                        2,
                      )}{" "}
                      left after
                    </p>
                  </>
                ) : null}
              </button>

              <button
                onClick={() => setPaymentMethod("khqr")}
                className={`card-shadow w-full rounded-2xl border bg-white p-3.5 text-left ${
                  paymentMethod === "khqr"
                    ? "border-brand-blue bg-[#F3F5FF]"
                    : "border-[#E1DDD3]"
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF1FC]">
                    <QrCode className="h-4.5 w-4.5 text-brand-blue" />
                  </span>
                  <div className="flex-1">
                    <span className="text-[13.5px] font-bold text-[#16151F]">
                      KHQR / Bank
                    </span>
                    <p className="text-[11.5px] text-[#6B685F]">
                      Pay via ABA PayWay
                    </p>
                  </div>
                  <RadioDot selected={paymentMethod === "khqr"} />
                </div>
              </button>
            </div>
          </section>

          <section className="mt-5 px-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              Promo code
            </p>
            <div className="flex gap-2">
              <input
                value={promoInput}
                onChange={(e) => {
                  setPromoInput(e.target.value);
                  setPromoError(null);
                }}
                placeholder="Enter code (optional)"
                className="card-shadow min-h-11 flex-1 rounded-full border border-[#E1DDD3] bg-white px-4 text-[12.5px] text-[#16151F]"
              />
              <button
                onClick={applyPromo}
                className="min-h-11 shrink-0 rounded-full border border-[#E1DDD3] bg-white px-4 text-[12.5px] font-bold text-[#16151F]"
              >
                Apply
              </button>
            </div>
            {promoError ? (
              <p className="mt-1.5 text-[11.5px] text-danger-text">
                {promoError}
              </p>
            ) : promoApplied ? (
              <p className="mt-1.5 text-[11.5px] text-positive-text">
                Code applied — ${discount.toFixed(2)} off.
              </p>
            ) : null}
          </section>

          <section className="mt-5 px-5">
            <div className="card-shadow space-y-2.5 rounded-2xl border border-[#E1DDD3] bg-white p-4">
              {selectedCourts.map((court) => (
                <SummaryRow
                  key={court.id}
                  label={`${court.courtType.name} ${court.code} · ${formatDurationMinutes(duration)}`}
                  value={`$${courtTotal(court).toFixed(2)}`}
                />
              ))}
              {promoApplied ? (
                <SummaryRow
                  label="Promo discount"
                  value={`-$${discount.toFixed(2)}`}
                />
              ) : null}
              <SummaryRow label="Branch" value={branchName} />
              <div className="flex items-baseline justify-between border-t border-[#E1DDD3] pt-2.5">
                <span className="text-[13px] font-bold text-[#16151F]">
                  Total
                </span>
                <span
                  className="text-[22px] text-brand-blue"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  ${total.toFixed(2)}
                </span>
              </div>
            </div>
          </section>

          {error ? (
            <p className="mx-5 mt-3 rounded-2xl bg-danger-bg px-4 py-3 text-[12.5px] text-danger-text">
              {error}
            </p>
          ) : null}

          <div className="sticky bottom-0 z-20 mt-6 border-t border-[#E1DDD3] bg-[#F1EFEA]/95 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-sm">
            <button
              onClick={confirmBooking}
              disabled={
                submitting ||
                selectedCourts.length === 0 ||
                (paymentMethod === "credits" &&
                  MOCK_CUSTOMER.creditBalance < total)
              }
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
            >
              {submitting ? "Confirming…" : "Confirm booking"}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
