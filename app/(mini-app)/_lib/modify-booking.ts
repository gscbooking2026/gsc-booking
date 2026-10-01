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

/** "Pay $12.00 (credit $5.00 + KHQR $7.00)" / "Refund $8.00 to credit" —
 *  the one-line recap on the outcome screen. */
export function modifySummaryLine(quote: ModifyQuote): string {
  if (quote.difference < 0)
    return `Refund ${formatCurrency(-quote.difference)} to credit`;
  if (quote.difference === 0) return "No price change";
  const parts = [
    ...(quote.creditApplied > 0
      ? [{ name: "credit", amount: quote.creditApplied }]
      : []),
    ...(quote.bankDue > 0 ? [{ name: "KHQR", amount: quote.bankDue }] : []),
  ];
  const detail =
    parts.length > 1
      ? parts.map((p) => `${p.name} ${formatCurrency(p.amount)}`).join(" + ")
      : (parts[0]?.name ?? "");
  return `Pay ${formatCurrency(quote.difference)} (${detail})`;
}

type PriceRow = { label: string; value: string; struck?: boolean; hint?: string };

/** The summary card's price lines below "New total", styled like the booking
 *  payment card: the credits spent (struck, with what's left of the balance)
 *  only when credit pays part of it, then one bold line that matches the
 *  button. A cheaper change has no bold line — "New total" says it all
 *  (user, 2026-10-01). */
export function modifyPriceRows(
  quote: ModifyQuote,
  creditBalance?: number,
): { rows: PriceRow[]; total: PriceRow | null } {
  if (quote.difference < 0) return { rows: [], total: null };
  if (quote.difference === 0) return { rows: [], total: { label: "No price change", value: "" } };
  const rows: PriceRow[] =
    quote.creditApplied > 0
      ? [
          { label: "Extra to pay", value: formatCurrency(quote.difference) },
          {
            label: "Credits",
            value: formatCurrency(quote.creditApplied),
            struck: true,
            ...(creditBalance != null
              ? { hint: `${formatCurrency(Math.max(0, creditBalance - quote.creditApplied))} credits left` }
              : {}),
          },
        ]
      : [];
  return {
    rows,
    total: { label: "Total", value: formatCurrency(quote.bankDue) },
  };
}

/** The confirm sheet's one question, naming what the change costs or gives back. */
export function confirmChangeQuestion(quote: ModifyQuote): string {
  if (quote.bankDue > 0) return `Change this booking and pay ${formatCurrency(quote.bankDue)}?`;
  if (quote.difference < 0) return `Change this booking and get ${formatCurrency(-quote.difference)} back as credit?`;
  if (quote.difference > 0) return `Change this booking using ${formatCurrency(quote.creditApplied)} credit?`;
  return "Change this booking?";
}

export function confirmChangeLabel(quote: ModifyQuote | null): string {
  return quote && quote.bankDue > 0
    ? `Pay ${formatCurrency(quote.bankDue)} & confirm`
    : "Confirm";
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
    isEqual(
      [...booking.hours].sort(),
      halfHoursFromStart(selection.startTime, selection.duration),
    )
  );
}

/** The date strip: a week from today, stretched to reach the booking's own
 *  date so the current session is always pickable. */
export function modifyDays(today: string, bookingDate: string): string[] {
  const start = new Date(`${today}T00:00:00.000Z`);
  const until = Math.round(
    (new Date(`${bookingDate}T00:00:00.000Z`).getTime() - start.getTime()) /
      86_400_000,
  );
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
