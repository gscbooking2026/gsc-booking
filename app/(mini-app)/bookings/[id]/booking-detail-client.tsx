"use client";

import { useEffect } from "react";
import useSWR from "swr";
import { useParams, useRouter } from "next/navigation";
import { ScreenHeader } from "../../_components/screen-header";
import { LoadingSpinner } from "../../_components/loading-spinner";
import {
  BookingTicket,
  TicketRow,
  ticketDate,
} from "../../_components/booking-ticket";
import { customerFetcher } from "../../_lib/api";
import {
  bookingDuration,
  bookingTimeRange,
  canPreviewBooking,
  paidWithLabel,
} from "../../_lib/booking-detail";
import { formatCurrency } from "@/lib/format";
import type { CustomerBooking } from "../../_lib/types";

/** A booking's ticket, opened from its card on My Bookings — the same
 *  receipt the customer saw on "You're booked!", rebuilt from the saved
 *  booking. Reads the list the previous screen already fetched (as Modify
 *  does), so it opens instantly from cache. */
export function BookingDetailClient() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { data } = useSWR<{ bookings: CustomerBooking[]; replaced?: Record<string, string> }>(
    "/api/customer/bookings",
    customerFetcher,
  );
  // A replaced booking id (a Telegram link, an old bookmark) opens the
  // booking that replaced it (2026-10-16).
  const replacedBy = data?.replaced?.[id];
  useEffect(() => {
    if (replacedBy) router.replace(`/bookings/${replacedBy}`);
  }, [replacedBy, router]);

  if (!data || replacedBy) return <LoadingSpinner />;
  const booking = data.bookings.find((b) => b.id === id) ?? null;
  const back = () => router.push("/bookings");

  if (!booking || !canPreviewBooking(booking)) {
    return (
      <div>
        <ScreenHeader title="MY" accent="BOOKING" onBack={back} />
        <p className="card-shadow mx-5 mt-4 rounded-2xl border border-[#E1DDD3] bg-white p-4 text-[12.5px] text-[#6B685F]">
          {booking
            ? "Only confirmed bookings have a ticket to show."
            : "This booking can't be found."}
        </p>
      </div>
    );
  }

  return (
    <div className="pb-6">
      <ScreenHeader title="MY" accent="BOOKING" onBack={back} />

      <BookingTicket
        branch={booking.branchName}
        court={booking.courtCode}
        tag={booking.sport ?? booking.courtType}
        date={booking.date ? ticketDate(booking.date) : "—"}
        time={bookingTimeRange(booking.hours)}
        lineItem={{
          label: `1x Court · ${bookingDuration(booking.hours)}`,
          value: (
            <span className="font-bold text-[#16151F]">
              {formatCurrency(booking.subTotal)}
            </span>
          ),
        }}
        bookingNo={booking.no}
        footer={paidWithLabel(booking.paidWith)}
      >
        {booking.discount > 0 ? (
          <TicketRow
            label={booking.promoCode ? `Promo · ${booking.promoCode}` : "Promo"}
            value={`−${formatCurrency(booking.discount)}`}
          />
        ) : null}
        {/* The line item above already carries the court's price, so there is
            no Subtotal row. Then Total — the price after promo, never less
            credit. No Credit row (2026-10-14): how it was paid is the footer. */}
        <TicketRow
          label="Total"
          value={formatCurrency(booking.total)}
          total
          // Only under a Promo row — straight under the line item, whose own
          // bottom rule is already there, it drew a double line.
          divided={booking.discount > 0}
        />
      </BookingTicket>
    </div>
  );
}
