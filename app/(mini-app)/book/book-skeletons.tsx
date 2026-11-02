"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { ScreenHeader } from "../_components/screen-header";
import { useI18n } from "../_i18n/provider";

/**
 * Loading placeholders for the /book wizard's first two steps. Each one has
 * the same outer box as the real control it stands in for (height, radius,
 * grid), so nothing jumps when the data arrives.
 */

const sectionLabel =
  "mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]";

/** Court type buttons — one row of the 2-column grid. */
export function CourtTypeSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-2" aria-hidden>
      <Skeleton className="h-11 rounded-2xl" />
      <Skeleton className="h-11 rounded-2xl" />
    </div>
  );
}

/** The 7-day date strip. */
export function DateStripSkeleton() {
  return (
    <div className="flex gap-2 overflow-hidden pb-1" aria-hidden>
      {Array.from({ length: 7 }, (_, i) => (
        <Skeleton key={i} className="h-[54px] w-14 shrink-0 rounded-2xl" />
      ))}
    </div>
  );
}

/** The hour-block grid (3 columns). */
export function TimeGridSkeleton() {
  return (
    <div className="grid grid-cols-3 gap-2" aria-hidden>
      {Array.from({ length: 9 }, (_, i) => (
        <Skeleton key={i} className="h-11 rounded-2xl" />
      ))}
    </div>
  );
}

/** The price line under the duration stepper. */
export function DurationPriceSkeleton() {
  return <Skeleton className="mx-auto mt-1 h-3 w-12" aria-hidden />;
}

/** Court rows — code + descriptor on the left, price + radio on the right. */
export function CourtListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="mt-2 space-y-2" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="card-shadow flex items-center justify-between rounded-2xl border border-[#E1DDD3] bg-white p-3.5"
        >
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-3 w-28" />
          </div>
          <div className="flex items-center gap-3">
            <Skeleton className="h-3.5 w-12" />
            <Skeleton className="h-5 w-5 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The whole "court" step, shown while the profile and venue load on first
 * mount. Keeps the real header (back still works) so only the content pulses.
 */
export function BookCourtStepSkeleton({ onBack }: { onBack: () => void }) {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t("common.loading")}>
      <ScreenHeader step={t("book.court.step")} onBack={onBack} />
      <section className="px-5">
        <p className={sectionLabel}>{t("book.court.courtType")}</p>
        <CourtTypeSkeleton />
      </section>
      <section className="mt-4 px-5">
        <p className={sectionLabel}>{t("book.court.pickDate")}</p>
        <DateStripSkeleton />
      </section>
      <section className="mt-4 px-5">
        <p className={sectionLabel}>{t("book.court.chooseTime")}</p>
        <TimeGridSkeleton />
      </section>
    </div>
  );
}
