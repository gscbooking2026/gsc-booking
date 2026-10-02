"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, MapPin, X } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import { formatBookingWhen } from "./booking-card";
import type { CustomerBooking } from "../_lib/types";
import {
  CANCEL_REASONS,
  OTHER_REASON_MAX_LENGTH,
  cancelReasonText,
  type CancelReason,
} from "@/lib/cancel-reasons";

type Step = 1 | 2 | 3;

/**
 * The cancel flow for My Bookings (2026-10-02), as a bottom sheet in three
 * steps: review the booking and refund → say why → confirm. Cancelling frees
 * the court and moves money with no undo, so the tap that does it is the
 * last of several, and every step offers a way out (Keep booking, Back, ×).
 *
 * Same surface as TopUpSheet (backdrop, handle, Anton headline, round close
 * button, Escape, focus hand-back) — the one overlay pattern the Customer
 * Design System allows.
 */
export function CancelBookingSheet({
  booking,
  cancelling,
  onClose,
  onConfirm,
}: {
  /** The booking to cancel; the sheet is closed while this is null. */
  booking: CustomerBooking | null;
  cancelling: boolean;
  onClose: () => void;
  /** `reason` is the picked choice, or "Other: <their words>". */
  onConfirm: (booking: CustomerBooking, reason: string) => void;
}) {
  const open = !!booking;
  const [step, setStep] = useState<Step>(1);
  const [reason, setReason] = useState<CancelReason | null>(null);
  // What the customer typed under "Other" — kept if they pick another reason
  // and come back, so switching doesn't wipe it.
  const [otherText, setOtherText] = useState("");
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  // Every opening starts again at step 1 with no reason picked — the
  // "adjust state during render" pattern, as in the walk-in drawer.
  const [shownId, setShownId] = useState<string | null>(null);
  const bookingId = booking?.id ?? null;
  if (bookingId !== shownId) {
    setShownId(bookingId);
    setStep(1);
    setReason(null);
    setOtherText("");
  }

  // Focus onto the sheet when it opens, back to the card's Cancel button once
  // it closes — see TopUpSheet.
  useEffect(() => {
    if (!open) return;
    previouslyFocusedRef.current = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();
    return () => {
      previouslyFocusedRef.current?.focus?.();
    };
  }, [open]);

  // Escape closes it like the close button — but not mid-cancel, so the
  // request isn't left running behind a sheet that looks dismissed.
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !cancelling) onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, cancelling, onClose]);

  if (!booking) return null;

  const refund = formatCurrency(booking.total);
  const otherTrimmed = otherText.trim();
  /** "Other" needs their own words too (2026-10-02). */
  const reasonReady = reason === "Other" ? otherTrimmed.length > 0 : !!reason;
  const finalReason = reason ? cancelReasonText(reason, otherText) : "";
  const heading =
    step === 1 ? (
      <>
        Cancel <span className="brand-gradient-text">booking?</span>
      </>
    ) : step === 2 ? (
      <>
        Why are you <span className="brand-gradient-text">cancelling?</span>
      </>
    ) : (
      <>
        Are you <span className="brand-gradient-text">sure?</span>
      </>
    );

  const keepButton = (
    <button
      onClick={onClose}
      disabled={cancelling}
      className="min-h-11 flex-1 rounded-full border border-[#E1DDD3] bg-white text-[12.5px] font-bold text-[#16151F] disabled:opacity-50"
    >
      Keep booking
    </button>
  );
  const continueButton = (
    <button
      onClick={() => setStep((s) => (s + 1) as Step)}
      // Step 2 needs a reason picked before moving on (2026-10-02).
      disabled={step === 2 && !reasonReady}
      className="min-h-11 flex-1 rounded-full bg-[#16151F] text-[12.5px] font-bold text-white disabled:opacity-40"
    >
      Continue
    </button>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
      onClick={cancelling ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-sheet-heading"
        className="card-shadow-lg max-h-[85vh] w-full overflow-y-auto rounded-t-3xl border-t border-[#E1DDD3] bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[#E1DDD3]" />

        <div className="flex items-start justify-between gap-3 px-5 pt-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {step > 1 ? (
                <button
                  onClick={() => setStep((s) => (s - 1) as Step)}
                  disabled={cancelling}
                  className="-ml-1 flex min-h-8 items-center gap-0.5 rounded-full pr-1 text-[12px] font-bold text-brand-blue disabled:opacity-50"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </button>
              ) : null}
              <span
                className="text-[11px] font-bold tracking-wide text-[#8A8598] uppercase"
                aria-live="polite"
              >
                Step {step} of 3
              </span>
            </div>
            <h2
              id="cancel-sheet-heading"
              className="mt-1.5 inline-block -skew-x-3 text-[22px] leading-none uppercase text-[#16151F]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {heading}
            </h2>
          </div>
          <button
            ref={closeButtonRef}
            onClick={onClose}
            disabled={cancelling}
            aria-label="Close"
            className="card-shadow flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E1DDD3] bg-white disabled:opacity-50"
          >
            <X className="h-4 w-4 text-[#16151F]" />
          </button>
        </div>

        {/* Progress: one bar per step, filled up to the current one. */}
        <div className="mt-3 flex gap-1.5 px-5" aria-hidden="true">
          {[1, 2, 3].map((n) => (
            <span
              key={n}
              className={`h-1 flex-1 rounded-full ${
                n <= step ? "bg-brand-blue" : "bg-[#E1DDD3]"
              }`}
            />
          ))}
        </div>

        <div className="px-5 pt-4 pb-6">
          {step === 1 ? (
            <>
              <div className="rounded-2xl border border-[#E1DDD3] bg-[#FAF9F6] p-3.5">
                <p className="text-[14px] font-bold text-[#16151F]">
                  {booking.no}
                </p>
                <p className="text-[14px] font-bold text-[#16151F]">
                  {booking.courtType} {booking.courtCode}
                </p>
                <p className="mt-0.5 text-[12.5px] text-[#6B685F]">
                  {formatBookingWhen(booking)}
                </p>
                <p className="mt-0.5 flex items-center gap-1 text-[12.5px] text-[#6B685F]">
                  <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {booking.branchName}
                </p>
              </div>
              <div className="mt-4 flex items-baseline justify-between gap-3">
                <span className="text-[13px] text-[#6B685F]">
                  Refund to your credit
                </span>
                <span className="text-[16px] font-bold text-[#16151F] tabular-nums">
                  {refund}
                </span>
              </div>
              <div className="mt-5 flex gap-2">
                {keepButton}
                {continueButton}
              </div>
            </>
          ) : step === 2 ? (
            <>
              <p className="text-[12.5px] text-[#6B685F]">
                Pick one to continue.
              </p>
              <div
                role="radiogroup"
                aria-label="Reason for cancelling"
                className="mt-3 flex flex-col gap-2"
              >
                {CANCEL_REASONS.map((r) => {
                  const picked = reason === r;
                  return (
                    <button
                      key={r}
                      role="radio"
                      aria-checked={picked}
                      onClick={() => setReason(r)}
                      className={`flex min-h-11 items-center gap-3 rounded-2xl border px-3.5 text-left text-[13px] font-bold text-[#16151F] ${
                        picked
                          ? "border-brand-blue bg-[#F3F5FF]"
                          : "border-[#E1DDD3] bg-white"
                      }`}
                    >
                      <span
                        className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border-2 ${
                          picked ? "border-brand-blue" : "border-[#C9C5BB]"
                        }`}
                        aria-hidden="true"
                      >
                        {picked ? (
                          <span className="h-2 w-2 rounded-full bg-brand-blue" />
                        ) : null}
                      </span>
                      {r}
                    </button>
                  );
                })}
              </div>
              {reason === "Other" ? (
                <div className="mt-3">
                  <label
                    htmlFor="cancel-other-reason"
                    className="text-[12px] font-bold text-[#16151F]"
                  >
                    Tell us why
                  </label>
                  {/* 16px text: smaller makes iOS zoom the page on focus. */}
                  <textarea
                    id="cancel-other-reason"
                    value={otherText}
                    onChange={(e) => setOtherText(e.target.value)}
                    maxLength={OTHER_REASON_MAX_LENGTH}
                    rows={3}
                    autoFocus
                    placeholder="Type your reason"
                    className="mt-1.5 w-full resize-none rounded-2xl border border-[#E1DDD3] bg-white px-3.5 py-2.5 text-[16px] text-[#16151F] placeholder:text-[#8A8598] focus:border-brand-blue focus:outline-none"
                  />
                  <p className="mt-1 text-right text-[11px] text-[#8A8598] tabular-nums">
                    {otherText.length}/{OTHER_REASON_MAX_LENGTH}
                  </p>
                </div>
              ) : null}
              <div className="mt-5 flex gap-2">
                {keepButton}
                {continueButton}
              </div>
            </>
          ) : (
            <>
              <ul className="space-y-2 rounded-2xl border border-[#E1DDD3] bg-[#FAF9F6] p-3.5 text-[13px] text-[#16151F]">
                <li>{refund} goes back to your credit</li>
                <li className="font-bold text-danger-text">
                  This can&rsquo;t be undone.
                </li>
              </ul>
              <div className="mt-5 flex gap-2">
                {keepButton}
                <button
                  onClick={() => onConfirm(booking, finalReason)}
                  disabled={cancelling}
                  className="min-h-11 flex-1 rounded-full bg-danger-text text-[12.5px] font-bold text-white disabled:opacity-50"
                >
                  {cancelling ? "Cancelling…" : "Cancel booking"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
