"use client";

import Image from "next/image";
import Link from "next/link";
import useSWR from "swr";
import { ChevronRight } from "lucide-react";
import { HomeHeader } from "./_components/home-header";
import { BookingCard } from "./_components/booking-card";
import {
  BranchCardsSkeleton,
  HomeSkeleton,
  UpcomingCardSkeleton,
} from "./_components/skeletons";
import { haptic } from "./_lib/telegram";
import { useTelegram } from "./_components/telegram-provider";
import { customerFetcher } from "./_lib/api";
import type {
  CustomerBooking,
  CustomerBranch,
  CustomerProfile,
  VenueSummary,
} from "./_lib/types";

const BRANCH_PHOTOS = [
  "/brand/photo-courts-interior.jpg",
  "/brand/photo-exterior-night.jpg",
];

export function HomeClient() {
  const { data: me } = useSWR<{ customer: CustomerProfile }>(
    "/api/customer/me",
    customerFetcher,
  );
  const { data: venue } = useSWR<VenueSummary>(
    "/api/customer/venue",
    customerFetcher,
  );
  const { data: bookings } = useSWR<{ bookings: CustomerBooking[] }>(
    "/api/customer/bookings",
    customerFetcher,
  );
  const { data: branches } = useSWR<{ branches: CustomerBranch[] }>(
    "/api/customer/branches",
    customerFetcher,
  );

  const { user: telegramUser } = useTelegram();
  const telegramFullName = telegramUser
    ? [telegramUser.first_name, telegramUser.last_name]
        .filter(Boolean)
        .join(" ")
    : null;
  const name = telegramFullName || me?.customer.name;

  const nextBooking = (bookings?.bookings ?? [])
    .filter(
      (booking) =>
        booking.status === "paid" &&
        (!booking.startsAt || new Date(booking.startsAt) >= new Date()),
    )
    .sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""))[0];

  // Home's header needs the branch + a resolved name before it can render
  // anything meaningful — bookings can trail in after.
  if (!venue || !name) return <HomeSkeleton />;

  return (
    <div>
      <div className="relative">
        <HomeHeader branch={venue.branch} name={name} />

        <section className="relative -mt-8 px-5">
          <div className="card-shadow-lg rounded-2xl border border-[#E1DDD3] bg-white p-4">
            <p className="text-[11px] font-bold uppercase tracking-wide text-[#8A8598]">
              Welcome back
            </p>
            <p className="mt-1 text-[17px] font-bold text-[#16151F]">{name}</p>
          </div>
        </section>
      </div>

      {!branches || branches.branches.length > 0 ? (
        <section className="mt-6 px-5">
          <h2 className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
            Choose a branch to book
          </h2>
          {!branches ? (
            <BranchCardsSkeleton />
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-3">
              {branches.branches.map((branch, index) => (
                <Link
                  key={branch.id}
                  href={`/book?branchId=${branch.id}`}
                  onClick={() => haptic()}
                  aria-label={`Book a court at ${branch.name}`}
                  className="card-shadow relative block h-28 overflow-hidden rounded-2xl border border-[#E1DDD3]"
                >
                  <Image
                    src={BRANCH_PHOTOS[index % BRANCH_PHOTOS.length]}
                    alt=""
                    fill
                    sizes="200px"
                    className="object-cover"
                  />
                  <div className="absolute inset-0 bg-linear-to-t from-black/75 via-black/10 to-transparent" />
                  <span className="absolute right-2 top-2 flex h-6 items-center gap-0.5 rounded-full bg-white pl-2.5 pr-1.5 text-[11px] font-bold uppercase text-brand-blue">
                    Book
                    <ChevronRight className="h-3 w-3" />
                  </span>
                  <div className="absolute inset-x-0 bottom-0 p-3">
                    <p className="text-[11px] text-white/80">
                      {branch.courtCount}{" "}
                      {branch.courtCount === 1 ? "court" : "courts"}
                    </p>
                    <p className="text-[14px] font-bold leading-tight text-white">
                      {branch.name}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      ) : null}

      <section className="mt-6 px-5">
        <div className="flex items-center justify-between">
          <h2 className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
            Your Upcoming
          </h2>
          <Link
            href="/bookings"
            className="text-[12px] font-bold text-brand-blue"
          >
            See all
          </Link>
        </div>
        <div className="mt-3">
          {/* Until bookings arrive, "no upcoming sessions" would be a guess. */}
          {!bookings ? (
            <UpcomingCardSkeleton />
          ) : nextBooking ? (
            <BookingCard booking={nextBooking} compact />
          ) : (
            <p className="card-shadow rounded-2xl border border-[#E1DDD3] bg-white p-4 text-[12.5px] text-[#6B685F]">
              No upcoming sessions. Pick a branch above to grab a court.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
