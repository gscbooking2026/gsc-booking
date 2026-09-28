import { isEqual } from "lodash-es";
import { formatCurrency } from "@/lib/format";
import { halfHoursFromStart } from "@/lib/time";

/** Pure pieces of the Mini App's Modify booking screen (2026-09-26). */

export const MAX_MODIFICATIONS = 2;

export type ModifySelection = {
  date: string;
  startTime: string;
  duration: number;
  courtId: string;
};

/** The server's quote — the only numbers the screen shows. */
export type ModifyQuote = {
  difference: number;
  creditApplied: number;
  bankDue: number;
};

export function modifyButtonLabel(modificationCount: number): string {
  return `Modify (${modificationCount}/${MAX_MODIFICATIONS})`;
}

/** "Pay $12.00 (credit $5.00 + KHQR $7.00)" / "Refund $8.00 to credit". */
export function modifySummaryLine(quote: ModifyQuote): string {
  if (quote.difference < 0) return `Refund ${formatCurrency(-quote.difference)} to credit`;
  if (quote.difference === 0) return "No price change";
  const parts = [
    ...(quote.creditApplied > 0 ? [{ name: "credit", amount: quote.creditApplied }] : []),
    ...(quote.bankDue > 0 ? [{ name: "KHQR", amount: quote.bankDue }] : []),
  ];
  const detail =
    parts.length > 1
      ? parts.map((p) => `${p.name} ${formatCurrency(p.amount)}`).join(" + ")
      : (parts[0]?.name ?? "");
  return `Pay ${formatCurrency(quote.difference)} (${detail})`;
}

export function confirmChangeLabel(quote: ModifyQuote | null): string {
  return quote && quote.bankDue > 0 ? `Pay ${formatCurrency(quote.bankDue)} & change` : "Confirm change";
}

/** The booking's current session, as the picker's starting selection. */
export function initialModifySelection(booking: {
  date: string;
  hours: string[];
  courtId: string;
}): ModifySelection {
  const hours = [...booking.hours].sort();
  return {
    date: booking.date,
    startTime: hours[0],
    duration: hours.length * 30,
    courtId: booking.courtId,
  };
}

export function isSameSession(
  booking: { date: string; hours: string[]; courtId: string },
  selection: ModifySelection,
): boolean {
  return (
    booking.date === selection.date &&
    booking.courtId === selection.courtId &&
    isEqual([...booking.hours].sort(), halfHoursFromStart(selection.startTime, selection.duration))
  );
}

/** The date strip: a week from today, stretched to reach the booking's own
 *  date so the current session is always pickable. */
export function modifyDays(today: string, bookingDate: string): string[] {
  const start = new Date(`${today}T00:00:00.000Z`);
  const until = Math.round((new Date(`${bookingDate}T00:00:00.000Z`).getTime() - start.getTime()) / 86_400_000);
  const count = Math.max(7, until + 1);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(start);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}

/** The payment to check when ABA sends the customer back to this screen.
 *  A cancelled checkout is checked too: settling it marks it failed, which
 *  frees the booking for another change instead of waiting out the payment. */
export function checkoutFromReturnUrl(
  params: Pick<URLSearchParams, "get">,
): { tranId: string; amount: number } | null {
  const tranId = params.get("tranId");
  return tranId ? { tranId, amount: 0 } : null;
}
