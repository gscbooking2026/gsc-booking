"use client";

import { useState } from "react";
import useSWR from "swr";
import { ScreenHeader } from "../_components/screen-header";
import { BookingCard } from "../_components/booking-card";
import { customerFetcher, customerPost } from "../_lib/api";
import type { CustomerBooking } from "../_lib/types";

type Filter = "upcoming" | "past";

const OPEN_STATUSES = ["confirmed", "pending"];

export function BookingsClient() {
  const [filter, setFilter] = useState<Filter>("upcoming");
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading, mutate } = useSWR<{ bookings: CustomerBooking[] }>(
    "/api/customer/bookings",
    customerFetcher,
  );

  const isUpcoming = (booking: CustomerBooking) =>
    OPEN_STATUSES.includes(booking.status) &&
    (!booking.startsAt || new Date(booking.startsAt) >= new Date());

  const visible = (data?.bookings ?? []).filter((booking) =>
    filter === "upcoming" ? isUpcoming(booking) : !isUpcoming(booking),
  );

  async function cancel(booking: CustomerBooking) {
    setCancellingId(booking.id);
    setError(null);
    try {
      await customerPost(`/api/customer/bookings/${booking.id}/cancel`);
      mutate();
    } catch (e) {
      // The API owns the 2-hour deadline; if it refuses, its wording is what
      // the customer should read.
      setError((e as Error).message);
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <div>
      <ScreenHeader title="MY" accent="BOOKINGS" />

      <div className="flex gap-2 px-5">
        {(["upcoming", "past"] as Filter[]).map((id) => (
          <button
            key={id}
            onClick={() => setFilter(id)}
            className={`min-h-11 flex-1 rounded-full border text-[12.5px] font-bold capitalize ${
              filter === id
                ? "border-[#1E3FBF] bg-[#1E3FBF] text-white"
                : "border-[#E4E1DA] bg-white text-[#16151F]"
            }`}
          >
            {id}
          </button>
        ))}
      </div>

      {error ? (
        <p className="mx-5 mt-3 rounded-2xl bg-danger-bg px-4 py-3 text-[12.5px] text-danger-text">
          {error}
        </p>
      ) : null}

      <div className="mt-4 space-y-3 px-5">
        {isLoading ? (
          <p className="text-[12.5px] text-[#6B685F]">Loading…</p>
        ) : visible.length === 0 ? (
          <p className="rounded-2xl border border-[#E4E1DA] bg-white p-4 text-[12.5px] text-[#6B685F]">
            Nothing here yet.
          </p>
        ) : (
          visible.map((booking) => (
            <BookingCard
              key={booking.id}
              booking={booking}
              onCancel={cancel}
              cancelling={cancellingId === booking.id}
            />
          ))
        )}
      </div>
    </div>
  );
}
