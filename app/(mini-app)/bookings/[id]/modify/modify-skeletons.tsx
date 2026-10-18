import { Skeleton } from "@/components/ui/skeleton";
import { ScreenHeader } from "../../../_components/screen-header";
import { DateStripSkeleton, TimeGridSkeleton } from "../../../book/book-skeletons";

/**
 * Loading placeholders for the Modify booking wizard (2026-10-17), built from
 * the /book wizard's own pieces so both read the same. Each matches the outer
 * box of what it stands in for, so nothing jumps when the data arrives.
 */

const sectionLabel =
  "mb-2 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]";

/** The whole first step, while the customer's bookings load. Keeps the real
 *  header (back still works) so only the content pulses. */
export function ModifyTimeStepSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <div role="status" aria-label="Loading">
      <ScreenHeader title="MODIFY" accent="BOOKING" step="STEP 1 OF 3" onBack={onBack} />
      <section className="px-5">
        <p className={sectionLabel}>Pick a date</p>
        <DateStripSkeleton />
      </section>
      <section className="mt-4 px-5">
        <p className={sectionLabel}>Choose a time</p>
        <TimeGridSkeleton />
      </section>
    </div>
  );
}

/** The summary card's price lines while the change is priced: "New total"
 *  and the bold Total. */
export function ChangePriceSkeleton() {
  return (
    <div className="space-y-2.5" aria-hidden>
      <div className="flex items-center justify-between">
        <Skeleton className="h-3.5 w-20" />
        <Skeleton className="h-3.5 w-14" />
      </div>
      <div className="flex items-center justify-between border-t border-[#E1DDD3] pt-2.5">
        <Skeleton className="h-3.5 w-12" />
        <Skeleton className="h-6 w-20" />
      </div>
    </div>
  );
}

/** The Payment Method card (user, 2026-10-17) while the change is priced —
 *  same box as `PaymentMethodCard atTop`: title, then the Credit and ABA
 *  KHQR rows. A cheaper change has no card, so it goes once the price is in. */
export function PaymentMethodCardSkeleton() {
  return (
    <section className="px-5" aria-hidden>
      <div className="card-shadow rounded-3xl border border-[#E1DDD3] bg-white p-4">
        {/* The title line is 24px tall (16px text), so the card lines up. */}
        <div className="mb-3 flex h-6 items-center">
          <Skeleton className="h-4.5 w-36" />
        </div>
        <div className="space-y-2.5">
          {[0, 1].map((i) => (
            <div
              key={i}
              className="flex items-center gap-3 rounded-2xl border border-[#E1DDD3] p-3.5"
            >
              <Skeleton className="h-11 w-11 shrink-0 rounded-xl" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-20" />
                <Skeleton className="h-3 w-28" />
              </div>
              <Skeleton className="h-5 w-5 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
