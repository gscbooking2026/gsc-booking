import { ChevronLeft } from "lucide-react";

/**
 * Round 7 header pattern (docs/DESIGN.md): flat page background, Anton
 * headline below with the gradient accent on one word only — the screen's
 * single "gradient moment" unless it also has a hero number.
 *
 * Only Home carries the logo badge, via its own bespoke `HomeHeader` — every
 * other screen in the reference (docs/screens/GSC Mini App - Booking
 * Flow.html) shows either the circular back button or nothing at all up top,
 * never the logo. Pass `onBack` for the former; omit it for a screen with
 * nothing there (e.g. My Bookings). `step` is the small caption inline with
 * the back button ("BOOK A COURT", "STEP 2 OF 3") — `eyebrow` is the
 * secondary line under the headline instead (the date/time/branch context).
 */
export function ScreenHeader({
  eyebrow,
  title,
  accent,
  onBack,
  step,
}: {
  eyebrow?: string;
  title?: string;
  accent?: string;
  onBack?: () => void;
  step?: string;
}) {
  const hasTopRow = Boolean(onBack || step);

  return (
    <header className="px-5 pt-5 pb-3">
      {hasTopRow ? (
        <div className="flex items-center gap-2">
          {onBack ? (
            <button
              onClick={onBack}
              aria-label="Back"
              className="card-shadow flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E1DDD3] bg-white"
            >
              <ChevronLeft className="h-4 w-4 text-[#16151F]" />
            </button>
          ) : null}
          {step ? (
            <p className="text-[11px] font-bold uppercase tracking-wide text-[#8A8598]">
              {step}
            </p>
          ) : null}
        </div>
      ) : null}

      {title ? (
        <h1
          className={`inline-block -skew-x-3 text-[26px] leading-none uppercase text-[#16151F] ${hasTopRow ? "mt-4" : ""}`}
          style={{ fontFamily: "var(--font-display)" }}
        >
          {title}
          {accent ? (
            <span className="brand-gradient-text"> {accent}</span>
          ) : null}
        </h1>
      ) : null}
      {eyebrow ? (
        <p className="mt-1 text-[13px] text-[#6B685F]">{eyebrow}</p>
      ) : null}
    </header>
  );
}
