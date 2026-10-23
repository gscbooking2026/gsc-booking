"use client";

import { useEffect, useState } from "react";
import { useI18n } from "../_i18n/provider";
import { formatTimeLeft } from "../_lib/payment-poll";

/** Ticks once a second while there is an expiry to count down to. `null`
 *  until the first tick — `Date.now()` can't run during render
 *  (react-hooks/purity), so the first reading comes from a timer. */
function useNow(active: boolean): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const first = setTimeout(() => setNow(Date.now()), 0);
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [active]);
  return now;
}

/** "m:ss" left on a checkout, or null (closed, unknown, or before the first
 *  tick). For inline use, e.g. the "Payment in progress" offer. */
export function useTimeLeft(expiresAtMs: number | null | undefined): string | null {
  const now = useNow(expiresAtMs != null);
  return expiresAtMs == null || now == null ? null : formatTimeLeft(expiresAtMs, now);
}

/**
 * The confirming screen's countdown (2026-09-29): "Time left 2:41" until ABA
 * closes the checkout. At 0:00 the poll resolves the screen to "couldn't
 * confirm" (`isCheckoutClosed`), so nothing is shown past it. Nothing while
 * the expiry is unknown.
 */
export function TimeLeft({ expiresAtMs }: { expiresAtMs: number | null | undefined }) {
  const { t } = useI18n();
  const left = useTimeLeft(expiresAtMs);
  if (!left) return null;
  return (
    <p className="mt-4 text-[12.5px] font-semibold text-[#16151F] tabular-nums" aria-live="off">
      {t("bookings.timeLeft", { left })}
    </p>
  );
}
