import { isEqual } from "lodash-es";
import { formatCurrency } from "@/lib/format";
import type { PayWith } from "@/lib/core/payment-split";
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

/** The change's split from the customer's pick (2026-10-16): Credit or KHQR
 *  pays the whole extra, as on a new booking. Nothing to split otherwise. */
export function modifySplit(difference: number, payWith: PayWith | null): ModifyQuote {
  const due = difference > 0 ? difference : 0;
  return {
    difference,
    creditApplied: payWith === "credits" ? due : 0,
    bankDue: payWith === "khqr" ? due : 0,
  };
}

/** Where an old id on the modify route should go (review fix, 2026-10-16):
 *  a booking replaced by a change opens its replacement's modify screen, so
 *  quotes and changes never post against the cancelled row. `busy` (an
 *  outcome, a checkout or a submit on screen) keeps the customer where they
 *  are — this very change is what replaced the id. */
export function modifyRedirectId(
  id: string,
  replaced: Record<string, string> | undefined,
  busy: boolean,
): string | null {
  if (busy) return null;
  return replaced?.[id] ?? null;
}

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

/** The summary card's price line below "New total": the extra as one bold
 *  "Total" (2026-10-16 — how it's paid is the Payment Method card's job). A
 *  cheaper change has no bold line — "New total" says it all (2026-10-01). */
export function modifyPriceRows(quote: ModifyQuote): { rows: PriceRow[]; total: PriceRow | null } {
  if (quote.difference < 0) return { rows: [], total: null };
  if (quote.difference === 0) return { rows: [], total: { label: "No price change", value: "" } };
  return { rows: [], total: { label: "Total", value: formatCurrency(quote.difference) } };
}

/** Payment codes for the change ticket's "Paid by …" footer (2026-10-17):
 *  a pricier change names how the extra was paid (credit or KHQR, the
 *  customer's pick); a cheaper or same-price change took no money, so it
 *  shows how the booking itself was paid. */
export function changePaidWith(quote: ModifyQuote, bookingPaidWith: string[]): string[] {
  if (quote.difference <= 0) return bookingPaidWith;
  return [
    ...(quote.creditApplied > 0 ? ["credits"] : []),
    ...(quote.bankDue > 0 ? ["khqr"] : []),
  ];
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
