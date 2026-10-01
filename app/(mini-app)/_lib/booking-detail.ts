import { formatDurationMinutes, hhmmTo12Hour, hhmmToMinutes, minutesToHHMM } from "@/lib/time";
import type { CustomerBooking } from "./types";

/** Only a paid booking has a ticket worth showing (user, 2026-09-30) —
 *  pending/cancelled/expired/failed cards stay untappable. */
export function canPreviewBooking(booking: Pick<CustomerBooking, "status">): boolean {
  return booking.status === "paid" || booking.status === "completed";
}

const METHOD_NAMES: Record<string, string> = {
  credits: "Credits",
  khqr: "ABA PayWay",
  cash: "Cash",
};

/** The ticket footer: "Paid with Credits + ABA PayWay". Null when nothing
 *  recorded how it was paid, so the footer is left off rather than guessed. */
export function paidWithLabel(codes: string[]): string | null {
  if (codes.length === 0) return null;
  return `Paid with ${codes.map((c) => METHOD_NAMES[c] ?? c).join(" + ")}`;
}

/** "06:00 PM - 07:30 PM" from the booking's half-hour marks; "—" if slotless. */
export function bookingTimeRange(hours: string[]): string {
  if (hours.length === 0) return "—";
  const sorted = [...hours].sort();
  const end = minutesToHHMM(hhmmToMinutes(sorted[sorted.length - 1]) + 30);
  return `${hhmmTo12Hour(sorted[0])} - ${hhmmTo12Hour(end)}`;
}

/** "1h 30m" — each mark is one 30-minute unit. */
export function bookingDuration(hours: string[]): string {
  return formatDurationMinutes(hours.length * 30);
}

/** The ticket's closing rows, matching the admin's pricing panel: any credit
 *  used is taken off as its own row, and the total is what's left — the
 *  "Booking Amount" (total − credit), so $0.00 when credits paid it all. */
export function ticketPayment(booking: Pick<CustomerBooking, "total" | "creditApplied">): {
  credits: number | null;
  total: number;
} {
  if (booking.creditApplied <= 0) return { credits: null, total: booking.total };
  return {
    credits: booking.creditApplied,
    total: Math.round((booking.total - booking.creditApplied) * 100) / 100,
  };
}
