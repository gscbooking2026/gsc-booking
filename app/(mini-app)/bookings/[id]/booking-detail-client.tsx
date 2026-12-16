"use client";

import useSWR from "swr";
import { useParams, useRouter } from "next/navigation";
import { ScreenHeader } from "../../_components/screen-header";
import { LoadingSpinner } from "../../_components/loading-spinner";
import { useI18n } from "../../_i18n/provider";
import { formatDurationHours } from "../../_i18n/dates";
import {
  BookingTicket,
  TicketRow,
  ticketDate,
} from "../../_components/booking-ticket";
import { LIVE_BOOKINGS, customerFetcher } from "../../_lib/api";
import { useActiveBookingRedirect } from "../../_lib/use-active-booking";
import {
  bookingTimeRange,
  canPreviewBooking,
  paidWithLabel,
} from "../../_lib/booking-detail";
import { formatCurrency } from "@/lib/format";
import type { CustomerBooking } from "../../_lib/types";

/** A booking's ticket, opened from its card on My Bookings — the same
 *  receipt the customer saw on "You're booked!", rebuilt from the saved
 *  booking. Reads the list the previous screen already fetched, so it opens
 *  instantly from cache. */
export function BookingDetailClient() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { data } = useSWR<{ bookings: CustomerBooking[] }>(
    "/api/customer/bookings",
    customerFetcher,
    LIVE_BOOKINGS,
  );
  const { heading, lang, t } = useI18n();
  // An id the list no longer has — a booking changed since this link was
  // sent (Telegram notices, Back) — opens its current version.
  const redirect = useActiveBookingRedirect(
    id,
    data?.bookings.map((b) => b.id),
    true,
    (activeId) => `/bookings/${activeId}`,
  );

  if (!data || redirect.pending) return <LoadingSpinner />;
  const booking = data.bookings.find((b) => b.id === id) ?? null;
  const back = () => router.push("/bookings");

  if (!booking || !canPreviewBooking(booking)) {
    return (
      <div>
        <ScreenHeader heading={heading("bookings.detailTitle")} onBack={back} />
        <p className="card-shadow mx-5 mt-4 rounded-2xl border border-[#E1DDD3] bg-white p-4 text-[12.5px] text-[#6B685F]">
          {booking
            ? t("bookings.detail.notTicketable")
            : t("bookings.detail.notFound")}
        </p>
      </div>
    );
  }

  return (
    <div className="pb-6">
      <ScreenHeader heading={heading("bookings.detailTitle")} onBack={back} />

      <BookingTicket
        branch={booking.branchName}
        court={booking.courtCode}
        tag={booking.sport ?? booking.courtType}
        date={booking.date ? ticketDate(booking.date, lang) : "—"}
        time={bookingTimeRange(booking.hours)}
        duration={formatDurationHours(booking.hours.length * 30, lang)}
        lineItems={[{
          // The court by name; its length is the Duration row (2026-11-21).
          label: booking.courtCode,
          value: (
            <span className="font-bold text-[#16151F]">
              {/* The court alone — `subTotal` includes the add-ons, which
                  are their own rows below (2026-11-18). */}
              {formatCurrency(
                Math.round(
                  (booking.subTotal -
                    (booking.addOns ?? []).reduce((sum, l) => sum + l.amount, 0)) *
                    100,
                ) / 100,
              )}
            </span>
          ),
        }]}
        bookingNo={booking.no ?? "—"}
        footer={paidWithLabel(booking.paidWith, lang)}
      >
        {(booking.addOns ?? []).map((line) => (
          <TicketRow
            key={line.name}
            label={t("book.addOns.summaryLine", { name: line.name, qty: line.quantity })}
            value={formatCurrency(line.amount)}
          />
        ))}
        {booking.discount > 0 ? (
          <TicketRow
            label={
              booking.promoName
                ? t("book.receipt.promoWithCode", { code: booking.promoName })
                : t("book.receipt.promo")
            }
            value={`−${formatCurrency(booking.discount)}`}
          />
        ) : null}
        {/* The line item above already carries the court's price, so there is
            no Subtotal row. Then Total — the price after promo, never less
            credit. No Credit row (2026-10-14): how it was paid is the footer. */}
        <TicketRow
          label={t("book.receipt.total")}
          value={formatCurrency(booking.total)}
          total
          // Only under a Promo or add-on row — straight under the line item,
          // whose own bottom rule is already there, it drew a double line.
          divided={booking.discount > 0 || (booking.addOns ?? []).length > 0}
        />
      </BookingTicket>
      {/* The note the customer typed when booking (2026-11-20). */}
      {booking.customerNote ? (
        <section className="mt-4 px-5">
          <div className="card-shadow rounded-2xl border border-[#E1DDD3] bg-white p-4">
            <p className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
              {t("bookings.detail.note")}
            </p>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] text-[#16151F]">
              {booking.customerNote}
            </p>
          </div>
        </section>
      ) : null}
    </div>
  );
}
