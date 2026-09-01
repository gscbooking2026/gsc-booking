"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { ScreenHeader } from "../_components/screen-header";
import { customerFetcher, customerPost } from "../_lib/api";
import { useClientToday } from "../_lib/use-client-today";
import { haptic } from "../_lib/telegram";
import {
  SESSION_DURATIONS_MINUTES,
  formatDurationMinutes,
  halfHoursFromStart,
  hhmmTo12Hour,
} from "@/lib/time";
import type { AvailabilityResponse, AvailableCourt, AvailableHour } from "../_lib/types";

/** The seven days from `start` (YYYY-MM-DD), as the date strip's range. */
function daysFrom(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(`${start}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + i);
    return date.toISOString().slice(0, 10);
  });
}

/**
 * The booking flow, in the density docs/DESIGN.md locked from Padel Pro:
 * court-type chips → date strip → court cards → time-slot pills → an order
 * summary with a gradient total → the gradient CTA.
 */
export function BookClient() {
  const today = useClientToday();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const days = useMemo(() => (today ? daysFrom(today, 7) : []), [today]);
  const date = selectedDate ?? today;
  const [courtTypeId, setCourtTypeId] = useState<string | null>(null);
  const [courtId, setCourtId] = useState<string | null>(null);
  const [startTime, setStartTime] = useState<string | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const query = date
    ? `/api/customer/availability?date=${date}${courtTypeId ? `&courtTypeId=${courtTypeId}` : ""}`
    : null;
  const { data, isLoading, mutate } = useSWR<AvailabilityResponse>(query, customerFetcher);

  const courts = data?.courts ?? [];
  const court: AvailableCourt | undefined = courts.find((c) => c.id === courtId) ?? courts[0];

  // The session start+duration a customer has picked, as the half-hour marks it
  // actually occupies — the same shape the API and the walk-in drawer both use.
  const hours = startTime && duration ? halfHoursFromStart(startTime, duration) : [];

  /** Whether every half-hour block a start+duration combination would occupy is
   *  actually open right now — used to disable durations that would run into an
   *  already-booked or closed half-hour further along. */
  function sessionFits(start: string, durationMinutes: number) {
    return halfHoursFromStart(start, durationMinutes).every(
      (hour) => court?.hours.find((h) => h.hour === hour)?.available,
    );
  }

  // Every half-hour block carries its own rate — peak and off-peak differ — so
  // the total is summed per block rather than multiplied out from one price.
  const total = hours.reduce((sum, hour) => {
    const rate = court?.hours.find((h) => h.hour === hour)?.fullCourtRate;
    return sum + Number(rate ?? 0);
  }, 0);

  function reset() {
    setCourtId(null);
    setStartTime(null);
    setDuration(null);
    setError(null);
  }

  function pickStartTime(hour: string) {
    haptic();
    // Keep the current duration if it still fits from the new start; a fresh pick
    // defaults to a normal 1-hour session rather than the longest available run.
    // If the preferred length doesn't fit, fall back to the *shortest* one that
    // does — never silently expand past what was asked for.
    const preferred = duration ?? 60;
    const next = sessionFits(hour, preferred) ? preferred : SESSION_DURATIONS_MINUTES.find((d) => sessionFits(hour, d));
    setStartTime(hour);
    setDuration(next ?? null);
  }

  function pickDuration(durationMinutes: number) {
    haptic();
    setDuration(durationMinutes);
  }

  async function submit() {
    if (!court || !date || hours.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await customerPost<{ booking: { no: string } }>("/api/customer/bookings", {
        courtId: court.id,
        date,
        hours,
        pricingMode: "full_court",
        peopleCount: 1,
      });
      setConfirmed(result.booking.no);
      setStartTime(null);
      setDuration(null);
      // Someone else's booking may have landed while this screen sat open, so
      // the grid is re-read rather than patched.
      mutate();
    } catch (e) {
      // 409 = the slot was taken between render and tap; shown inline here
      // rather than as a toast (docs/TODOS.md D2).
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <ScreenHeader title="BOOK A" accent="COURT" />

      <section className="flex gap-2 overflow-x-auto px-5 pb-1">
        {[{ id: null, name: "All" }, ...(data?.courtTypes ?? [])].map((type) => (
          <button
            key={type.id ?? "all"}
            onClick={() => {
              setCourtTypeId(type.id);
              reset();
            }}
            className={`min-h-11 shrink-0 rounded-full border px-4 text-[12.5px] font-bold ${
              courtTypeId === type.id
                ? "border-[#1E3FBF] bg-[#1E3FBF] text-white"
                : "border-[#E4E1DA] bg-white text-[#16151F]"
            }`}
          >
            {type.name}
          </button>
        ))}
      </section>

      <section className="mt-3 flex gap-2 overflow-x-auto px-5 pb-1">
        {days.map((day) => {
          const parsed = new Date(`${day}T00:00:00`);
          const isActive = day === date;
          return (
            <button
              key={day}
              onClick={() => {
                setSelectedDate(day);
                reset();
              }}
              className={`w-14 shrink-0 rounded-2xl border py-2 text-center ${
                isActive ? "border-[#1E3FBF] bg-[#1E3FBF] text-white" : "border-[#E4E1DA] bg-white"
              }`}
            >
              <span className="block text-[10.5px] uppercase opacity-70">
                {parsed.toLocaleDateString("en-US", { weekday: "short" })}
              </span>
              <span className="block text-[17px]" style={{ fontFamily: "var(--font-display)" }}>
                {parsed.getDate()}
              </span>
            </button>
          );
        })}
      </section>

      <section className="mt-4 px-5">
        <h2 className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">Court</h2>
        <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
          {courts.map((option) => (
            <button
              key={option.id}
              onClick={() => {
                setCourtId(option.id);
                setStartTime(null);
                setDuration(null);
              }}
              className={`min-h-11 shrink-0 rounded-full border px-4 text-[12.5px] font-bold ${
                court?.id === option.id
                  ? "border-[#1E3FBF] bg-[#1E3FBF] text-white"
                  : "border-[#E4E1DA] bg-white text-[#16151F]"
              }`}
            >
              {option.code}
            </button>
          ))}
        </div>
      </section>

      <section className="mt-4 px-5">
        <h2 className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">Start time</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          {isLoading || !date ? (
            <p className="text-[12.5px] text-[#6B685F]">Loading…</p>
          ) : !court || court.hours.length === 0 ? (
            <p className="text-[12.5px] text-[#6B685F]">No open hours on this date.</p>
          ) : (
            court.hours.map((slot: AvailableHour) => {
              const isSelected = startTime === slot.hour;
              return (
                <button
                  key={slot.hour}
                  disabled={!slot.available}
                  onClick={() => pickStartTime(slot.hour)}
                  className={`min-h-11 rounded-full border px-3.5 text-[12.5px] font-bold ${
                    isSelected
                      ? "border-[#1E3FBF] bg-[#1E3FBF] text-white"
                      : slot.available
                        ? "border-[#E4E1DA] bg-white text-[#16151F]"
                        : "border-[#E4E1DA] bg-danger-bg text-danger-text opacity-60"
                  }`}
                >
                  {hhmmTo12Hour(slot.hour)}
                </button>
              );
            })
          )}
        </div>
      </section>

      {startTime && court ? (
        <section className="mt-4 px-5">
          <h2 className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">Duration</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {SESSION_DURATIONS_MINUTES.map((d) => {
              const fits = sessionFits(startTime, d);
              const isSelected = duration === d;
              return (
                <button
                  key={d}
                  disabled={!fits}
                  onClick={() => pickDuration(d)}
                  className={`min-h-11 rounded-full border px-3.5 text-[12.5px] font-bold ${
                    isSelected
                      ? "border-[#1E3FBF] bg-[#1E3FBF] text-white"
                      : fits
                        ? "border-[#E4E1DA] bg-white text-[#16151F]"
                        : "border-[#E4E1DA] bg-danger-bg text-danger-text opacity-60"
                  }`}
                >
                  {formatDurationMinutes(d)}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {hours.length > 0 && court ? (
        <section className="mt-5 px-5">
          <div className="rounded-2xl border border-[#E4E1DA] bg-white p-4">
            <div className="flex justify-between text-[12.5px]">
              <span className="text-[#6B685F]">
                {court.courtType.name} · {court.code}
              </span>
              <span className="text-[#16151F]">
                {hhmmTo12Hour(hours[0])} · {formatDurationMinutes(hours.length * 30)}
              </span>
            </div>
            <div className="mt-3 flex items-baseline justify-between border-t border-[#E4E1DA] pt-3">
              <span className="text-[12.5px] font-bold">Total</span>
              <span
                className="brand-gradient-text text-[24px]"
                style={{ fontFamily: "var(--font-display)" }}
              >
                ${total.toFixed(2)}
              </span>
            </div>
          </div>

          {error ? (
            <p className="mt-3 rounded-2xl bg-danger-bg px-4 py-3 text-[12.5px] text-danger-text">{error}</p>
          ) : null}

          <button
            onClick={submit}
            disabled={submitting}
            className="brand-gradient-bg mt-3 min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white disabled:opacity-50"
          >
            {submitting ? "Confirming…" : `Confirm · $${total.toFixed(2)}`}
          </button>
          <p className="mt-2 text-center text-[11.5px] text-[#6B685F]">
            Pay at the front desk. In-app payment arrives with ABA PayWay.
          </p>
        </section>
      ) : null}

      {confirmed ? (
        <p className="mx-5 mt-5 rounded-2xl bg-positive-bg px-4 py-3 text-[12.5px] text-positive-text">
          Booked. Your reference is {confirmed}.
        </p>
      ) : null}
    </div>
  );
}
