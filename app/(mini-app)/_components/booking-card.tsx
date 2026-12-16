"use client";

import { Calendar, ChevronRight, MapPin, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "./status-pill";
import { hhmmTo12Hour } from "@/lib/time";
import { formatMonthDay } from "../_i18n/dates";
import { useI18n } from "../_i18n/provider";
import { translate } from "../_i18n/translate";
import type { Lang } from "../_i18n/types";
import { modifyAction } from "../_lib/modify-booking";
import type { CustomerBooking } from "../_lib/types";

/** The clock, read outside render's pure path. */
function nowMs(): number {
  return Date.now();
}

/** "Today"/"Tomorrow" read better than a bare weekday on the booking rows
 *  (docs/screens/GSC Mini App - Booking Flow.html, screens 01 & 07). */
export function relativeOrShortDate(
  startsAt: string | null,
  lang: Lang,
  now: Date = new Date(),
): string {
  if (!startsAt) return "—";
  const date = new Date(startsAt);
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round(
    (startOfDay(date) - startOfDay(now)) / 86_400_000,
  );
  if (diffDays === 0) return translate(lang, "bookings.today");
  if (diffDays === 1) return translate(lang, "bookings.tomorrow");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return formatMonthDay(`${date.getFullYear()}-${mm}-${dd}`, lang);
}

/** "7:00 PM · 1 hour" / "6:00 PM · 2 hours" — the reference's spelled-out
 *  duration, distinct from the receipt's abbreviated "1h" (formatDurationMinutes).
 *  A booking that holds no hours reads as "—", the same as the admin table's
 *  slotless row (app/admin/(dashboard)/bookings/bookings-client.tsx). */
export function formatStartAndDuration(hours: string[], lang: Lang): string {
  if (hours.length === 0) return "—";
  const sorted = [...hours].sort();
  const totalHours = sorted.length / 2;
  const label = translate(lang, "bookings.hoursCount", { count: totalHours });
  return `${hhmmTo12Hour(sorted[0])} · ${label}`;
}

/** The card's date + time subtitle. Cancelled/expired/failed bookings give up their
 *  `BookingSlot` rows so the court is freed (lib/core/bookings.ts's
 *  SLOTLESS_BOOKING_STATUSES), which leaves them with no date or hours to show —
 *  the status pill carries the meaning instead, so the whole line collapses to "—"
 *  rather than reading "—, —". */
export function formatBookingWhen(
  booking: CustomerBooking,
  lang: Lang,
  now?: Date,
): string {
  if (booking.hours.length === 0) return "—";
  return `${relativeOrShortDate(booking.startsAt, lang, now)}, ${formatStartAndDuration(booking.hours, lang)}`;
}

/**
 * Bordered + a soft shadow — the Round 7 component style. `compact` renders
 * Home's lightweight "next booking" preview instead — icon + name/time/branch only,
 * no status pill, price, or actions (docs/DESIGN.md's Home section).
 */
export function BookingCard({
  booking,
  onCancel,
  onModify,
  onOpen,
  compact,
}: {
  booking: CustomerBooking;
  /** Opens the booking's ticket; the top of the card becomes tappable (with a
   *  chevron) only with this set. The caller decides which bookings qualify. */
  onOpen?: (booking: CustomerBooking) => void;
  /** Asks to cancel — the caller opens CancelBookingSheet to confirm it. */
  onCancel?: (booking: CustomerBooking) => void;
  /** Opens the Modify screen (2026-11-12) — beside Cancel when the booking
   *  can be changed, else one grey line saying why (or nothing). */
  onModify?: (booking: CustomerBooking) => void;
  compact?: boolean;
}) {
  const { t, lang } = useI18n();
  // Only asked when the card offers Modify at all.
  const modify = onModify ? modifyAction(booking, nowMs()) : null;
  // Blocked (2026-11-17): Modify stays, greyed out, and says why on tap.
  const modifyButton =
    modify && onModify ? (
      <button
        onClick={() =>
          modify.kind === "button" ? onModify(booking) : toast(t(modify.key))
        }
        aria-disabled={modify.kind !== "button"}
        className={`flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full border border-brand-blue/40 text-[12.5px] font-bold text-brand-blue ${
          modify.kind === "button" ? "" : "opacity-50"
        }`}
      >
        <Pencil className="h-4 w-4" aria-hidden="true" />
        {t("modify.button")}
      </button>
    ) : null;
  if (compact) {
    return (
      <div className="card-shadow flex items-center gap-3 rounded-2xl border border-[#E1DDD3] bg-white p-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF1FC]">
          <Calendar className="h-4.5 w-4.5 text-brand-blue" />
        </div>
        <div>
          <p className="text-[14px] font-bold text-[#16151F]">{booking.no}</p>

          <p className="text-[13.5px] font-bold text-[#16151F]">
            {booking.courtType} · {booking.courtCode}
          </p>
          <p className="mt-0.5 text-[12px] text-[#6B685F]">
            {formatBookingWhen(booking, lang)}
          </p>
          <p className="mt-0.5 flex items-center gap-1 text-[12px] text-[#6B685F]">
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {booking.branchName}
          </p>
        </div>
      </div>
    );
  }

  const summary = (
    <>
      <span className="block min-w-0">
        <span className="block text-[14px] font-bold text-[#16151F]">
          {booking.no}
        </span>
        <span className="block text-[14px] font-bold text-[#16151F]">
          {booking.courtType} · {booking.courtCode}
        </span>

        <span className="mt-0.5 block text-[12.5px] text-[#6B685F]">
          {formatBookingWhen(booking, lang)}
        </span>
        <span className="mt-0.5 flex items-center gap-1 text-[12.5px] text-[#6B685F]">
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {booking.branchName}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {/* <StatusPill status={booking.status} /> */}
        {onOpen ? (
          <ChevronRight className="h-4 w-4 text-[#8A8598]" aria-hidden="true" />
        ) : null}
      </span>
    </>
  );

  return (
    <article className="card-shadow rounded-2xl border border-[#E1DDD3] bg-white p-4">
      {/* Only the summary is the tap target, not the whole card — the action
          row below has its own buttons, and nesting them in one would be
          invalid and swallow their taps. */}
      {onOpen ? (
        <button
          type="button"
          onClick={() => onOpen(booking)}
          aria-label={t("bookings.card.viewTicket", { no: booking.no ?? "" })}
          className="flex w-full items-start justify-between gap-3 text-left"
        >
          {summary}
        </button>
      ) : (
        <div className="flex items-start justify-between gap-3">{summary}</div>
      )}

      {onCancel ? (
        booking.status === "pending" ? (
          <p className="mt-3 text-center text-[11.5px] text-[#8A8598]">
            {t("bookings.card.waiting")}
          </p>
        ) : booking.status === "unpaid" ? (
          // Booked by staff, to be paid at the counter (2026-10-01) —
          // nothing for the customer to do here.
          <p className="mt-3 text-center text-[11.5px] text-[#8A8598]">
            {t("bookings.card.payAtCounter")}
          </p>
        ) : booking.status === "paid" &&
          booking.locked &&
          booking.startsAt &&
          new Date(booking.startsAt).getTime() <= nowMs() ? (
          // Session started (the Past tab): no actions at all.
          null
        ) : booking.status === "paid" ? (
          // Cancel asks first in a bottom sheet (2026-10-02) — the caller's
          // CancelBookingSheet — instead of unfolding a confirm in the card.
          // Modify sits beside it (2026-11-12). Locked under 2h (2026-11-17):
          // Cancel stays, greyed out, and says why on tap.
          <div className="mt-3">
            <div className="flex gap-2">
              {modifyButton}
              <button
                onClick={() =>
                  booking.locked
                    ? toast(t("bookings.card.locked"))
                    : onCancel(booking)
                }
                aria-disabled={booking.locked}
                className={`flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full border border-danger-text/40 text-[12.5px] font-bold text-danger-text ${
                  booking.locked ? "opacity-50" : ""
                }`}
              >
                <X className="h-4 w-4" aria-hidden="true" />
                {t("common.cancel")}
              </button>
            </div>
            {/* No "n changes left" under the buttons (removed 2026-11-16). */}
          </div>
        ) : null
      ) : null}
    </article>
  );
}
