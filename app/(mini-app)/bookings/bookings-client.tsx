"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ScreenHeader } from "../_components/screen-header";
import { BalanceCard } from "../_components/balance-card";
import { BookingCard } from "../_components/booking-card";
import { MOCK_BOOKINGS, MOCK_CUSTOMER } from "../_lib/mock-data";
import type { CustomerBooking } from "../_lib/types";

type Filter = "upcoming" | "past";

const OPEN_STATUSES = ["confirmed", "pending"];

export function BookingsClient() {
  const [filter, setFilter] = useState<Filter>("upcoming");
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  // Mock-data pass (docs/DESIGN.md → Customer Design System) — local state
  // standing in for /api/customer/bookings; cancel below mutates it directly
  // instead of posting to the real endpoint. Swap back once wired for real.
  const [bookings, setBookings] = useState<CustomerBooking[]>(MOCK_BOOKINGS);

  const isUpcoming = (booking: CustomerBooking) =>
    OPEN_STATUSES.includes(booking.status) &&
    (!booking.startsAt || new Date(booking.startsAt) >= new Date());

  const visible = bookings.filter((booking) =>
    filter === "upcoming" ? isUpcoming(booking) : !isUpcoming(booking),
  );

  async function cancel(booking: CustomerBooking) {
    setCancellingId(booking.id);
    await new Promise((resolve) => setTimeout(resolve, 300));
    setBookings((prev) =>
      prev.map((b) => (b.id === booking.id ? { ...b, status: "cancelled" } : b)),
    );
    setCancellingId(null);
  }

  return (
    <div>
      <ScreenHeader title="MY" accent="BOOKINGS" />

      <div className="px-5">
        <BalanceCard balance={MOCK_CUSTOMER.creditBalance} />
      </div>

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
              onModify={() => toast("Modifying a booking is coming soon — call the front desk for now.")}
              cancelling={cancellingId === booking.id}
            />
          ))
        )}
      </div>
    </div>
  );
}
