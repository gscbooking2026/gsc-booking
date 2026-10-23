"use client";

import { useEffect, useRef, useState } from "react";
import { MapPin, X } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import { formatBookingWhen } from "./booking-card";
import { HeadingText } from "../_i18n/heading-text";
import { useI18n } from "../_i18n/provider";
import { cancelReasonOptions } from "../_lib/cancel-reason-options";
import type { CustomerBooking } from "../_lib/types";
import {
  CANCEL_NOTE_MAX_LENGTH,
  type CancelReason,
} from "@/lib/cancel-reasons";

type Step = 1 | 2 | 3;

/**
 * The cancel flow for My Bookings (2026-10-02), as a bottom sheet in three
 * steps: review the booking and refund → say why → confirm. Cancelling frees
 * the court and moves money with no undo, so the tap that does it is the
 * last of several, and every step offers a way out (Back, ×). Back on step 1
 * closes the sheet (2026-10-07 — it replaced "Keep booking").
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
  /** The picked choice and the optional note (2026-10-07), saved as
   *  cancel_reason / cancel_note. */
  onConfirm: (
    booking: CustomerBooking,
    cancel: { reason: CancelReason; note: string },
  ) => void;
}) {
  const { t, rich, heading, lang } = useI18n();
  const open = !!booking;
  const [step, setStep] = useState<Step>(1);
  const [reason, setReason] = useState<CancelReason | null>(null);
  // The note box under the reasons — always shown (2026-10-05), and kept
  // when the customer switches reason.
  const [note, setNote] = useState("");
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
    setNote("");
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
  /** A reason is required; the note is optional (2026-10-07). */
  const reasonReady = !!reason;
  const title = (
    <HeadingText
      heading={heading(
        step === 1
          ? "cancel.headingStart"
          : step === 2
            ? "cancel.headingReason"
            : "cancel.headingConfirm",
      )}
    />
  );

  // Back (2026-10-07, replacing "Keep booking"): one step back, or out of
  // the sheet from step 1.
  const backButton = (
    <button
      onClick={() => (step === 1 ? onClose() : setStep((s) => (s - 1) as Step))}
      disabled={cancelling}
      className="min-h-11 flex-1 rounded-full border border-[#E1DDD3] bg-white text-[12.5px] font-bold text-[#16151F] disabled:opacity-50"
    >
      {t("common.back")}
    </button>
  );
  const continueButton = (
    <button
      onClick={() => setStep((s) => (s + 1) as Step)}
      // Step 2 needs a reason before moving on; the note is optional.
      disabled={step === 2 && !reasonReady}
      className="brand-gradient-bg min-h-11 flex-1 rounded-full text-[12.5px] font-bold text-white transition-transform duration-150 active:scale-95 disabled:opacity-40 motion-reduce:transition-none"
    >
      {t("cancel.continue")}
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
            {/* No Back link up here (2026-10-07) — the Back button
                beside Continue does it. */}
            {/* Block, on its own line above the heading — inline, it ran
                into the inline-block heading beside it. */}
            <p
              className="flex min-h-8 items-center text-[11px] font-bold tracking-wide text-[#8A8598] uppercase"
              aria-live="polite"
            >
              {t("cancel.step", { step })}
            </p>
            <h2
              id="cancel-sheet-heading"
              className="font-headline mt-1.5 inline-block -skew-x-3 text-[22px] leading-none uppercase text-[#16151F]"
            >
              {title}
            </h2>
          </div>
          <button
            ref={closeButtonRef}
            onClick={onClose}
            disabled={cancelling}
            aria-label={t("common.close")}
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
                  {formatBookingWhen(booking, lang)}
                </p>
                <p className="mt-0.5 flex items-center gap-1 text-[12.5px] text-[#6B685F]">
                  <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {booking.branchName}
                </p>
              </div>
              <div className="mt-5 flex gap-2">
                {backButton}
                {continueButton}
              </div>
            </>
          ) : step === 2 ? (
            <>
              <p className="text-[12.5px] text-[#6B685F]">
                {t("cancel.pickOne")}
              </p>
              <div
                role="radiogroup"
                aria-label={t("cancel.reasonGroup")}
                className="mt-3 flex flex-col gap-2"
              >
                {cancelReasonOptions(lang).map(({ value: r, label }) => {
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
                      {label}
                    </button>
                  );
                })}
              </div>
              {/* Always open; optional since 2026-10-07. */}
              <div className="mt-3">
                <label
                  htmlFor="cancel-note"
                  className="text-[12px] font-bold text-[#16151F]"
                >
                  {t("cancel.tellUs")}{" "}
                  <span className="font-normal text-[#8A8598]">
                    {t("cancel.optional")}
                  </span>
                </label>
                {/* 16px text: smaller makes iOS zoom the page on focus. */}
                <textarea
                  id="cancel-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={CANCEL_NOTE_MAX_LENGTH}
                  rows={3}
                  placeholder={t("cancel.placeholder")}
                  className="mt-1.5 w-full resize-none rounded-2xl border border-[#E1DDD3] bg-white px-3.5 py-2.5 text-[16px] text-[#16151F] placeholder:text-[#8A8598] focus:border-brand-blue focus:outline-none"
                />
                <p className="mt-1 text-right text-[11px] text-[#8A8598] tabular-nums">
                  {note.length}/{CANCEL_NOTE_MAX_LENGTH}
                </p>
              </div>
              <div className="mt-5 flex gap-2">
                {backButton}
                {continueButton}
              </div>
            </>
          ) : (
            <>
              {/* One line (2026-10-05) — the "Are you sure?" heading and the
               *  red Cancel booking button already carry the warning. */}
              <p className="rounded-2xl border border-[#E1DDD3] bg-[#FAF9F6] p-3.5 text-[13px] text-[#16151F]">
                {rich("cancel.refund", {
                  amount: <span className="font-bold">{refund}</span>,
                })}
              </p>
              <div className="mt-5 flex gap-2">
                {backButton}
                <button
                  onClick={() =>
                    reason ? onConfirm(booking, { reason, note }) : undefined
                  }
                  disabled={cancelling}
                  className="min-h-11 flex-1 rounded-full bg-danger-text text-[12.5px] font-bold text-white disabled:opacity-50"
                >
                  {cancelling ? t("cancel.cancelling") : t("cancel.confirm")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
