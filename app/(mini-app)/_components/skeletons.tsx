"use client";

import Image from "next/image";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "../_i18n/provider";

/**
 * Loading placeholders for Home and My Bookings. Each matches the outer box
 * of the real card it stands in for (height, radius, border), so nothing
 * jumps when the data arrives.
 */

/** Home's branch photo cards — two across, like the real grid. */
export function BranchCardsSkeleton() {
  return (
    <div className="mt-3 grid grid-cols-2 gap-3" aria-hidden>
      <Skeleton className="h-28 rounded-2xl" />
      <Skeleton className="h-28 rounded-2xl" />
    </div>
  );
}

/** `BookingCard compact` — Home's "Your Upcoming" row. */
export function UpcomingCardSkeleton() {
  return (
    <div
      className="card-shadow flex items-center gap-3 rounded-2xl border border-[#E1DDD3] bg-white p-4"
      aria-hidden
    >
      <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
      <div className="flex-1 space-y-1.5">
        <Skeleton className="h-3.5 w-20" />
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-3 w-24" />
      </div>
    </div>
  );
}

/** Full `BookingCard` — My Bookings' list rows. */
export function BookingListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="card-shadow rounded-2xl border border-[#E1DDD3] bg-white p-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3 w-40" />
              <Skeleton className="h-3 w-24" />
            </div>
            <Skeleton className="h-5 w-14 rounded-full" />
          </div>
          <Skeleton className="mt-3 h-11 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/**
 * The whole Home screen while the venue and name load. The hero keeps its
 * real photo so the screen doesn't flash from grey to photo; only the text
 * on it pulses.
 */
export function HomeSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t("common.loading")}>
      <div className="relative">
        <div className="relative h-72 w-full overflow-hidden">
          <Image
            src="/brand/photo-exterior-night.jpg"
            alt=""
            fill
            sizes="430px"
            className="object-cover"
            priority
          />
          <div className="absolute inset-0 bg-linear-to-b from-black/55 via-black/45 to-black/85" />
          <div className="relative flex h-full flex-col px-5 pt-5 pb-10">
            <div className="flex items-center justify-between">
              <Skeleton className="h-9 w-9 rounded-xl bg-white/20" />
              <div className="flex items-center gap-2">
                <Skeleton className="h-9 w-16 rounded-full bg-white/20" />
                <Skeleton className="h-9 w-9 rounded-full bg-white/20" />
              </div>
            </div>
            <div className="mt-auto space-y-2">
              <Skeleton className="h-3 w-44 bg-white/20" />
              <Skeleton className="h-6.5 w-40 bg-white/20" />
            </div>
          </div>
        </div>

        <section className="relative -mt-8 px-5">
          <div className="card-shadow-lg space-y-2 rounded-2xl border border-[#E1DDD3] bg-white p-4">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-4.5 w-36" />
          </div>
        </section>
      </div>

      <section className="mt-6 px-5">
        <Skeleton className="h-3 w-40" />
        <BranchCardsSkeleton />
      </section>

      <section className="mt-6 px-5">
        <Skeleton className="h-3 w-28" />
        <div className="mt-3">
          <UpcomingCardSkeleton />
        </div>
      </section>
    </div>
  );
}
