"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { ScreenHeader } from "../_components/screen-header";
import { BalanceCard } from "../_components/balance-card";
import { BookingCard } from "../_components/booking-card";
import { LoadingSpinner } from "../_components/loading-spinner";
import { customerFetcher, customerPost } from "../_lib/api";
import type { CustomerBooking, CustomerProfile } from "../_lib/types";

type Filter = "upcoming" | "past";

const OPEN_STATUSES = ["confirmed", "pending"];

export function BookingsClient() {
  const [filter, setFilter] = useState<Filter>("upcoming");
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const { data: me } = useSWR<{ customer: CustomerProfile }>("/api/customer/me", customerFetcher);
  const { data, mutate } = useSWR<{ bookings: CustomerBooking[] }>(
    "/api/customer/bookings",
    customerFetcher,
    { onError: () => toast.error("Failed to load bookings.") },
  );
  const bookings = data?.bookings ?? [];

  const isUpcoming = (booking: CustomerBooking) =>
    OPEN_STATUSES.includes(booking.status) &&
    (!booking.startsAt || new Date(booking.startsAt) >= new Date());

  const visible = bookings.filter((booking) =>
    filter === "upcoming" ? isUpcoming(booking) : !isUpcoming(booking),
  );

  async function cancel(booking: CustomerBooking) {
    setCancellingId(booking.id);
    try {
      await customerPost(`/api/customer/bookings/${booking.id}/cancel`);
      await mutate();
      toast.success("Booking cancelled.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to cancel booking.");
    } finally {
      setCancellingId(null);
    }
  }

  // Waiting for both together avoids "Nothing here yet" flashing before the
  // real list has actually arrived — `bookings` alone can't tell "empty" from
  // "still loading" apart.
  if (!me || !data) return <LoadingSpinner />;

  return (
    <div>
      <ScreenHeader title="MY" accent="BOOKINGS" />

      <BalanceCard balance={me.customer.creditBalance} />

      <div className="mt-4 flex gap-2 px-5">
        {(["upcoming", "past"] as Filter[]).map((id) => (
          <button
            key={id}
            onClick={() => setFilter(id)}
            className={`min-h-11 flex-1 rounded-full border text-[12.5px] font-bold capitalize ${
              filter === id
                ? "border-brand-blue bg-brand-blue text-white"
                : "border-[#E1DDD3] bg-white text-[#16151F]"
            }`}
          >
            {id}
          </button>
        ))}
      </div>

      <div className="mt-4 space-y-3 px-5">
        {visible.length === 0 ? (
          <p className="card-shadow rounded-2xl border border-[#E1DDD3] bg-white p-4 text-[12.5px] text-[#6B685F]">
            Nothing here yet.
          </p>
        ) : (
          visible.map((booking) => (
            <BookingCard
              key={booking.id}
              booking={booking}
              onCancel={cancel}
              onModify={() =>
                toast(
                  "Modifying a booking is coming soon — call the front desk for now.",
                )
              }
              cancelling={cancellingId === booking.id}
            />
          ))
        )}
      </div>
    </div>
  );
}
