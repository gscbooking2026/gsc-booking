"use client";

import { useState } from "react";
import useSWR from "swr";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ScreenHeader } from "../_components/screen-header";
import { BalanceCard } from "../_components/balance-card";
import { BookingCard } from "../_components/booking-card";
import { CancelBookingSheet } from "../_components/cancel-booking-sheet";
import { LoadingSpinner } from "../_components/loading-spinner";
import { customerFetcher, customerPost } from "../_lib/api";
import { canPreviewBooking } from "../_lib/booking-detail";
import { haptic } from "../_lib/telegram";
import { formatCurrency } from "@/lib/format";
import type { CustomerBooking, CustomerProfile } from "../_lib/types";

type Filter = "upcoming" | "past";

const OPEN_STATUSES = ["paid", "pending", "unpaid"];

type CancelResponse = {
  refund: { amount: number; creditBalance: number };
};

export function BookingsClient() {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("upcoming");
  // The booking whose Cancel was tapped: CancelBookingSheet asks to confirm
  // it (2026-10-02, replacing the confirm that unfolded inside the card).
  const [cancelTarget, setCancelTarget] = useState<CustomerBooking | null>(
    null,
  );
  const [cancelling, setCancelling] = useState(false);

  const { data: me, mutate: mutateMe } = useSWR<{ customer: CustomerProfile }>(
    "/api/customer/me",
    customerFetcher,
  );
  const { data, mutate: mutateBookings } = useSWR<{
    bookings: CustomerBooking[];
  }>("/api/customer/bookings", customerFetcher, {
    onError: () => toast.error("Failed to load bookings."),
  });
  const bookings = data?.bookings ?? [];

  async function cancelBooking(booking: CustomerBooking, reason: string) {
    setCancelling(true);
    try {
      // The reason is saved to the booking's external_note (2026-10-02).
      const { refund } = await customerPost<CancelResponse>(
        `/api/customer/bookings/${booking.id}/cancel`,
        { reason },
      );
      haptic("medium");
      // Both refetched together: the balance card sits at the top of this same
      // screen, so a refund that showed in the toast but not in the balance
      // would read as if it hadn't landed.
      await Promise.all([mutateBookings(), mutateMe()]);
      toast.success(
        refund.amount > 0
          ? `Booking cancelled. ${formatCurrency(refund.amount)} returned to your credit.`
          : "Booking cancelled.",
      );
    } catch (e) {
      // The API's own message, not a generic one — the 409 here is the 2h
      // window having closed while this screen sat open, and it tells the
      // customer to call the front desk.
      toast.error(
        e instanceof Error ? e.message : "Couldn't cancel that booking.",
      );
      // Refresh anyway: a booking cancelled from another device (or by staff)
      // reads as an error here, and the list should stop offering to cancel it.
      void mutateBookings();
    } finally {
      // Closed either way: on success the booking has left Upcoming, and on
      // failure the toast says why and the list has been refreshed.
      setCancelling(false);
      setCancelTarget(null);
    }
  }

  const isUpcoming = (booking: CustomerBooking) =>
    OPEN_STATUSES.includes(booking.status) &&
    (!booking.startsAt || new Date(booking.startsAt) >= new Date());

  const visible = bookings.filter((booking) =>
    filter === "upcoming" ? isUpcoming(booking) : !isUpcoming(booking),
  );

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

      <div className="mt-4 space-y-3 px-5 pb-4">
        {visible.length === 0 ? (
          <p className="card-shadow rounded-2xl border border-[#E1DDD3] bg-white p-4 text-[12.5px] text-[#6B685F]">
            Nothing here yet.
          </p>
        ) : (
          visible.map((booking) => (
            <BookingCard
              key={booking.id}
              booking={booking}
              onCancel={(b) => {
                haptic();
                setCancelTarget(b);
              }}
              // Modify is hidden for now (user, 2026-10-02) — My Bookings
              // offers Cancel only. Restore this prop to bring it back.
              // onModify={(b) => {
              //   haptic();
              //   router.push(`/bookings/${b.id}/modify`);
              // }}
              onOpen={
                canPreviewBooking(booking)
                  ? (b) => {
                      haptic();
                      router.push(`/bookings/${b.id}`);
                    }
                  : undefined
              }
            />
          ))
        )}
      </div>

      <CancelBookingSheet
        booking={cancelTarget}
        cancelling={cancelling}
        onClose={() => setCancelTarget(null)}
        onConfirm={cancelBooking}
      />
    </div>
  );
}
