"use client";

import useSWR from "swr";
import { ScreenHeader } from "./_components/screen-header";
import { BalanceCard } from "./_components/balance-card";
import { BookingCard } from "./_components/booking-card";
import { customerFetcher } from "./_lib/api";
import { getTelegramFirstName } from "./_lib/telegram";
import type { CustomerBooking, CustomerProfile, NewsItem } from "./_lib/types";

export function HomeClient() {
  const { data: me } = useSWR<{ customer: CustomerProfile }>("/api/customer/me", customerFetcher);
  const { data: news } = useSWR<{ news: NewsItem[] }>("/api/customer/news", customerFetcher);
  const { data: bookings } = useSWR<{ bookings: CustomerBooking[] }>(
    "/api/customer/bookings",
    customerFetcher,
  );

  const name = getTelegramFirstName() ?? me?.customer.name ?? "there";
  const upcoming = (bookings?.bookings ?? []).filter(
    (booking) =>
      booking.status === "confirmed" && (!booking.startsAt || new Date(booking.startsAt) >= new Date()),
  );

  return (
    <div>
      <ScreenHeader eyebrow="Welcome back" title="HEY," accent={name.toUpperCase()} />

      <BalanceCard balance={me?.customer.creditBalance ?? 0} />

      <section className="mt-6 px-5">
        <h2 className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">Next up</h2>
        <div className="mt-3 space-y-3">
          {upcoming.length === 0 ? (
            <p className="rounded-2xl border border-[#E4E1DA] bg-white p-4 text-[12.5px] text-[#6B685F]">
              No upcoming sessions. Tap Book to grab a court.
            </p>
          ) : (
            upcoming.map((booking) => <BookingCard key={booking.id} booking={booking} />)
          )}
        </div>
      </section>

      {news?.news.length ? (
        <section className="mt-6 px-5">
          <h2 className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">News</h2>
          <div className="mt-3 space-y-3">
            {news.news.map((item) => (
              <article key={item.id} className="rounded-2xl border border-[#E4E1DA] bg-white p-4">
                <h3 className="text-[15px] font-bold text-[#16151F]">{item.title}</h3>
                {item.body ? <p className="mt-1 text-[12.5px] text-[#6B685F]">{item.body}</p> : null}
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
