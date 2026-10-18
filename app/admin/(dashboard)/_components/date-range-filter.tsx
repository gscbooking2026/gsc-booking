"use client";

import { useState, useSyncExternalStore } from "react";
import { format, parseISO } from "date-fns";
import { CalendarIcon, X } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { venueTodayISO } from "@/lib/time";
import {
  DATE_RANGE_PRESETS,
  EMPTY_DATE_RANGE,
  formatDateRange,
  matchingPreset,
  pickDay,
  presetRange,
  type DateRangeValue,
} from "@/lib/date-range";

/** Two months side by side from the `sm` breakpoint, one on a phone — two
 *  would run off a narrow screen. */
function useIsWide(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia("(min-width: 640px)");
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(min-width: 640px)").matches,
    () => true,
  );
}

const toDate = (iso: string) => (iso ? parseISO(iso) : undefined);
const toISO = (d: Date) => format(d, "yyyy-MM-dd");

/**
 * A date-range filter for the admin lists (2026-10-13, the Bookings
 * "Created" filter): one button that says what is applied, a panel of
 * presets beside a two-month calendar, and × to clear.
 *
 * Presets apply in one click. In the calendar the first click is the start
 * and the second the end (either order); the range applies and the panel
 * closes on that second click, so the list never refetches on half a range.
 * Closing early throws the half-picked range away. Days after today are off —
 * nothing has been created in the future.
 */
export function DateRangeFilter({
  label,
  value,
  onChange,
}: {
  /** What the dates are, e.g. "Created". Always shown on the button. */
  label: string;
  value: DateRangeValue;
  onChange: (value: DateRangeValue) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRangeValue>(value);
  const isWide = useIsWide();

  const todayISO = venueTodayISO();
  const active = !!(value.from || value.to);
  const preset = matchingPreset(value, todayISO);
  const presetLabel = DATE_RANGE_PRESETS.find((p) => p.key === preset)?.label;
  const summary = presetLabel ?? formatDateRange(value);

  function openChange(next: boolean) {
    // Each opening starts from what is applied, not from a range left half
    // picked last time.
    if (next) setDraft(value);
    setOpen(next);
  }

  function apply(next: DateRangeValue) {
    onChange(next);
    setOpen(false);
  }

  // Opens on the applied start's month; with nothing applied, on last month
  // and this one, so today sits in the right-hand month.
  const [ty, tm] = [Number(todayISO.slice(0, 4)), Number(todayISO.slice(5, 7))];
  const defaultMonth = toDate(value.from) ?? new Date(ty, tm - (isWide ? 2 : 1), 1);

  const hint = !draft.from
    ? "Pick the first day"
    : !draft.to
      ? `${formatDateRange({ from: draft.from, to: "" })} – pick the last day`
      : formatDateRange(draft);

  return (
    <div className="flex items-center">
      <Popover open={open} onOpenChange={openChange}>
        <PopoverTrigger
          render={
            <button
              type="button"
              className={cn(
                // Same look as FilterSelect beside it on Bookings: 12.5px
                // medium, violet once something is applied.
                "flex h-9 cursor-pointer items-center gap-1.5 border pr-3 pl-2.5 text-[12.5px] font-medium transition-colors",
                active
                  ? "rounded-l-lg border-brand-violet/45 bg-[#EDE8FB] text-brand-violet"
                  : "rounded-lg border-input bg-transparent hover:bg-muted",
              )}
            />
          }
        >
          <CalendarIcon
            className={cn("size-3.5", active ? "text-brand-violet" : "text-muted-foreground")}
            aria-hidden
          />
          <span className="tabular-nums">
            {active ? `${label}: ${summary}` : `${label}: Any time`}
          </span>
        </PopoverTrigger>

        <PopoverContent align="start" className="w-auto gap-0 p-0">
          <div className="flex flex-col sm:flex-row">
            <div
              className="flex flex-wrap gap-1 border-b border-[#E4E1DA] p-2 sm:w-[136px] sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0"
              aria-label={`${label} presets`}
              role="group"
            >
              {DATE_RANGE_PRESETS.map((p) => {
                const on = preset === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => apply(presetRange(p.key, todayISO))}
                    className={cn(
                      "cursor-pointer rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors",
                      on
                        ? "bg-[#1E3FBF] font-semibold text-white"
                        : "text-[#16151F] hover:bg-[#F5F6F8]",
                    )}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>

            <Calendar
              mode="range"
              numberOfMonths={isWide ? 2 : 1}
              defaultMonth={defaultMonth}
              selected={{ from: toDate(draft.from), to: toDate(draft.to) }}
              onSelect={(_range, day) => {
                const next = pickDay(draft, toISO(day));
                setDraft(next.draft);
                if (next.done) apply(next.draft);
              }}
              disabled={{ after: parseISO(todayISO) }}
              className="p-3"
            />
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-[#E4E1DA] px-3 py-2">
            <span className="text-[12.5px] text-[#6B685F] tabular-nums" aria-live="polite">
              {hint}
            </span>
            {active ? (
              <button
                type="button"
                onClick={() => apply(EMPTY_DATE_RANGE)}
                className="cursor-pointer rounded-md px-2 py-1 text-[12.5px] font-semibold text-[#1E3FBF] hover:bg-[#EEF1FC]"
              >
                Clear dates
              </button>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>

      {active ? (
        <button
          type="button"
          onClick={() => onChange(EMPTY_DATE_RANGE)}
          aria-label={`Clear ${label.toLowerCase()} dates`}
          title="Clear"
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-r-lg border border-l-0 border-brand-violet/45 bg-[#EDE8FB] text-brand-violet transition-colors hover:bg-[#E2DAF8]"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
