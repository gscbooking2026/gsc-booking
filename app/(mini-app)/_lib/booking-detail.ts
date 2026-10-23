import { hhmmTo12Hour, hhmmToMinutes, minutesToHHMM } from "@/lib/time";
import { formatDuration } from "../_i18n/dates";
import { paymentMethodLabel } from "../_i18n/labels";
import { translate } from "../_i18n/translate";
import type { Lang } from "../_i18n/types";
import type { CustomerBooking } from "./types";

/** Only a paid booking has a ticket worth showing (user, 2026-09-30) —
 *  pending/cancelled/expired/failed cards stay untappable. */
export function canPreviewBooking(
  booking: Pick<CustomerBooking, "status">,
): boolean {
  return booking.status === "paid" || booking.status === "completed";
}

/** The ticket footer, in place of a Credit row (2026-10-14): "Paid by
 *  credit", "Paid by KHQR", or "Paid by credit & KHQR" for an older split.
 *  Null when nothing recorded how it was paid, so the footer is left off
 *  rather than guessed. */
export function paidWithLabel(codes: string[], lang: Lang): string | null {
  if (codes.length === 0) return null;
  const methods = codes.map((c) => paymentMethodLabel(lang, c)).join(translate(lang, "common.listAnd"));
  return translate(lang, "common.paidBy", { methods });
}

/** "06:00 PM - 07:30 PM" from the booking's half-hour marks; "—" if slotless. */
export function bookingTimeRange(hours: string[]): string {
  if (hours.length === 0) return "—";
  const sorted = [...hours].sort();
  const end = minutesToHHMM(hhmmToMinutes(sorted[sorted.length - 1]) + 30);
  return `${hhmmTo12Hour(sorted[0])} - ${hhmmTo12Hour(end)}`;
}

/** "1h 30m" — each mark is one 30-minute unit. */
export function bookingDuration(hours: string[], lang: Lang): string {
  return formatDuration(hours.length * 30, lang);
}
