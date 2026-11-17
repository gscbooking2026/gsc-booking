"use client";

import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ScreenHeader } from "../_components/screen-header";
import { BookingCard } from "../_components/booking-card";
import { CancelBookingSheet } from "../_components/cancel-booking-sheet";
import { BookingListSkeleton } from "../_components/skeletons";
import { useI18n } from "../_i18n/provider";
import { languageStore, translateNow } from "../_i18n/store";
import { messageFromError, messageText } from "../_i18n/ui-message";
import { LIVE_BOOKINGS, customerFetcher, customerPost } from "../_lib/api";
import { canPreviewBooking } from "../_lib/booking-detail";
import { haptic } from "../_lib/telegram";
import { formatCurrency } from "@/lib/format";
import type { CustomerBooking } from "../_lib/types";
import type { CancelReason } from "@/lib/cancel-reasons";

type Filter = "upcoming" | "past";

/** Past is sent a page at a time (2026-10-21) — a regular can have 100+. */
const PAST_PAGE_SIZE = 20;

type BookingsPage = { bookings: CustomerBooking[]; total: number };

type CancelResponse = {
  refund: { amount: number; creditBalance: number };
};

export function BookingsClient() {
  const router = useRouter();
  const { heading, t } = useI18n();
  const [filter, setFilter] = useState<Filter>("upcoming");
  // The booking whose Cancel was tapped: CancelBookingSheet asks to confirm
  // it (2026-10-02, replacing the confirm that unfolded inside the card).
  const [cancelTarget, setCancelTarget] = useState<CustomerBooking | null>(
    null,
  );
  const [cancelling, setCancelling] = useState(false);

  const { mutate } = useSWRConfig();
  // Each tab asks the server for its own bookings (2026-10-21): only paid
  // ones are listed (cancelled ones no longer show), upcoming vs past is
  // whether the session has started, and the order is decided there too.
  const { data: upcomingData, mutate: mutateUpcoming } = useSWR<BookingsPage>(
    "/api/customer/bookings?scope=upcoming",
    customerFetcher,
    {
      ...LIVE_BOOKINGS,
      onError: () => toast.error(translateNow("bookings.errors.loadFailed")),
    },
  );
  // Past only loads once its tab is opened.
  const {
    data: pastPages,
    size: pastPageCount,
    setSize: setPastPageCount,
    isValidating: pastValidating,
    mutate: mutatePast,
  } = useSWRInfinite<BookingsPage>(
    (index) =>
      filter === "past"
        ? `/api/customer/bookings?scope=past&offset=${index * PAST_PAGE_SIZE}&limit=${PAST_PAGE_SIZE}`
        : null,
    customerFetcher,
    {
      ...LIVE_BOOKINGS,
      onError: () => toast.error(translateNow("bookings.errors.loadFailed")),
    },
  );
  const mutateBookings = () => Promise.all([mutateUpcoming(), mutatePast()]);

  async function cancelBooking(
    booking: CustomerBooking,
    cancel: { reason: CancelReason; note: string },
  ) {
    setCancelling(true);
    try {
      // Saved to the booking's cancel_reason and cancel_note (2026-10-05).
      const { refund } = await customerPost<CancelResponse>(
        `/api/customer/bookings/${booking.id}/cancel`,
        cancel,
      );
      haptic("medium");
      // The profile too: a refund lands in the credit Home shows
      // (2026-10-07), and it should be there when the customer goes back.
      await Promise.all([mutateBookings(), mutate("/api/customer/me")]);
      toast.success(
        refund.amount > 0
          ? translateNow("bookings.cancelledRefund", {
              amount: formatCurrency(refund.amount),
            })
          : translateNow("bookings.cancelled"),
      );
    } catch (e) {
      // The API's own message, not a generic one — the 409 here is the 2h
      // window having closed while this screen sat open, and it tells the
      // customer to call the front desk.
      toast.error(
        messageText(messageFromError(e, "bookings.errors.cancelFailed"), languageStore.get(), translateNow),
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

  // Offset pages can overlap when a booking crosses into Past between two
  // loads, so a booking already shown is not shown twice.
  const pastBookings = (pastPages ?? [])
    .flatMap((page) => page.bookings)
    .filter(
      (booking, index, all) =>
        all.findIndex((b) => b.id === booking.id) === index,
    );
  const pastTotal = pastPages?.[pastPages.length - 1]?.total ?? 0;
  const loadingMorePast =
    pastValidating && pastPages !== undefined && pastPages.length < pastPageCount;

  const data = filter === "upcoming" ? upcomingData : pastPages;
  const visible =
    filter === "upcoming" ? (upcomingData?.bookings ?? []) : pastBookings;

  return (
    <div>
      {/* Sticky (2026-10-21): the title and the tabs stay pinned together
          while scrolling a long Past list. The page-colour fill hides cards
          passing beneath; pb-2 gives the list the gap it had before. */}
      <div className="sticky top-0 z-10 bg-[#F1EFEA] pb-2">
        <ScreenHeader heading={heading("bookings.title")} />

        <div className="flex gap-2 px-5">
          {(["upcoming", "past"] as Filter[]).map((id) => (
            <button
              key={id}
              onClick={() => setFilter(id)}
              className={`min-h-11 flex-1 rounded-full border text-[12.5px] font-bold ${
                filter === id
                  ? "border-brand-blue bg-brand-blue text-white"
                  : "border-[#E1DDD3] bg-white text-[#16151F]"
              }`}
            >
              {t(`bookings.tabs.${id}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-2 space-y-3 px-5 pb-4">
        {/* Checked on `data`, not `bookings` — the empty-array fallback
          can't tell "empty" from "still loading", and "Nothing here yet"
          would flash before the real list arrives. */}
        {!data ? (
          <BookingListSkeleton />
        ) : visible.length === 0 ? (
          <p className="card-shadow rounded-2xl border border-[#E1DDD3] bg-white p-4 text-[12.5px] text-[#6B685F]">
            {t("bookings.empty")}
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
              // Modify v2 (2026-11-12): beside Cancel, as in the spec.
              onModify={(b) => {
                haptic();
                router.push(`/bookings/${b.id}/modify`);
              }}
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

        {filter === "past" && pastBookings.length > 0 ? (
          <div className="pt-1 text-center">
            {pastBookings.length < pastTotal ? (
              <button
                onClick={() => {
                  haptic();
                  void setPastPageCount(pastPageCount + 1);
                }}
                disabled={loadingMorePast}
                className="card-shadow min-h-11 w-full rounded-2xl border border-[#E1DDD3] bg-white text-[12.5px] font-bold uppercase tracking-wide text-brand-blue disabled:opacity-60"
              >
                {loadingMorePast ? t("bookings.loading") : t("bookings.showMore")}
              </button>
            ) : null}
            <p className="mt-2 text-[11px] text-[#6B685F]">
              {t("bookings.showing", { shown: pastBookings.length, total: pastTotal })}
            </p>
          </div>
        ) : null}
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
