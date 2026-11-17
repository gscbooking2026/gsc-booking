"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { ScreenHeader } from "../../../_components/screen-header";
import { useI18n } from "../../../_i18n/provider";
import {
  DateStripSkeleton,
  TimeGridSkeleton,
} from "../../../book/book-skeletons";

/**
 * Loading placeholders for the Modify booking screen, built from the /book
 * wizard's own pieces so both read the same. Each matches the outer box of
 * what it stands in for, so nothing jumps when the data arrives.
 */

const sectionLabel =
  "mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]";

/** The first step, while the customer's bookings load. Keeps the real
 *  header (Back still works) so only the content pulses. */
export function ModifyStepSkeleton({ onBack }: { onBack: () => void }) {
  const { t, heading } = useI18n();
  return (
    <div role="status" aria-label={t("common.loading")}>
      <ScreenHeader
        heading={heading("modify.heading")}
        step={t("book.duration.step", { n: 1, total: 3 })}
        onBack={onBack}
      />
      <section className="px-5">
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

/** The summary card's rows while the change is priced. */
export function ChangePriceSkeleton() {
  return (
    <div className="space-y-2.5" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center justify-between">
          <Skeleton className="h-3.5 w-20" />
          <Skeleton className="h-3.5 w-14" />
        </div>
      ))}
      <div className="flex items-center justify-between border-t border-[#E1DDD3] pt-2.5">
        <Skeleton className="h-3.5 w-12" />
        <Skeleton className="h-6 w-20" />
      </div>
    </div>
  );
}
