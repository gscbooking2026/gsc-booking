import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/format";
import { sendTelegramMessage } from "@/lib/telegram/bot";
import { escapeHtml } from "@/lib/core/booking-notice";
import type { CreditedReason } from "@/lib/core/payments";

/** What the credited message needs from a settled payment. */
export type CreditNoticeData = {
  tranId: string;
  amount: { toString(): string } | number | string;
  updatedAt: Date | null;
  customer: {
    name: string;
    username: string | null;
    telegramId: string | null;
    creditBalance: { toString(): string } | number | string;
  };
  /** The booking the payment was for — directly, or through the change it
   *  paid for. Null when neither is linked. */
  bookingNo: string | null;
};

/** "September 29, 2026, 4:33 PM" on the venue's clock, never the server's. */
const PAID_AT = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Phnom_Penh",
  year: "numeric",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** Why the money became credit, in the customer's words — one line per
 *  `CreditedReason`, and none that guesses a cause it wasn't given. */
function reasonLine(reason: CreditedReason): string {
  switch (reason) {
    case "hold-expired":
      return "Your payment arrived after the court hold ran out, so the court was released and the amount was added to your GSC balance.";
    case "balance-spent":
      return "Your credit balance was used by another booking first, so this booking was released and your payment was added to your GSC balance.";
    case "change-unavailable":
      return "That change couldn't be made any more, so your booking stays as it was and your payment was added to your GSC balance.";
    default:
      return "Your payment was added to your GSC balance.";
  }
}

/**
 * The message a Mini App customer receives when an ABA booking (or change)
 * payment settles as credit instead of a court (2026-10-12). The Mini App's
 * "Couldn't confirm" screen used to be the only place that said a late
 * payment would arrive as credit; with that screen gone, this is how the
 * customer hears it did. Same layout and tone as the top-up message
 * (topup-notice.ts). Telegram HTML; every value from the database is escaped.
 */
export function formatPaymentCredited(
  payment: CreditNoticeData,
  reason: CreditedReason,
): string {
  const telegram = payment.customer.username
    ? `@${payment.customer.username}`
    : (payment.customer.telegramId ?? "—");
  return [
    "💰 <b>PAYMENT ADDED AS CREDIT</b>",
    "",
    "📋 <b>Payment Details:</b>",
    `🆔 Reference: ${escapeHtml(payment.tranId)}`,
    ...(payment.bookingNo
      ? [`🎫 Booking: ${escapeHtml(payment.bookingNo)}`]
      : []),
    `👤 Customer: ${escapeHtml(payment.customer.name)}`,
    `📱 Telegram: ${escapeHtml(telegram)}`,
    "",
    `💵 Amount paid: ${formatCurrency(payment.amount.toString())}`,
    "💳 Payment: khqr",
    `👛 New balance: ${formatCurrency(payment.customer.creditBalance.toString())}`,
    `📅 Date: ${payment.updatedAt ? PAID_AT.format(payment.updatedAt) : "—"}`,
    "",
    `ℹ️ <i>${reasonLine(reason)}</i>`,
  ].join("\n");
}

/**
 * Sends PAYMENT ADDED AS CREDIT for a booking or change payment that has
 * just settled as credit. Best-effort and never throws, like
 * notifyTopUpSucceeded: it runs after the credit has committed, so a failed
 * lookup or Telegram refusing is logged and nothing else changes. Skips
 * unconfirmed payments, top-ups (they have their own message) and customers
 * with no Telegram account.
 */
export async function notifyPaymentCredited(
  paymentId: bigint,
  reason: CreditedReason,
): Promise<void> {
  try {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        tranId: true,
        purpose: true,
        status: true,
        amount: true,
        updatedAt: true,
        customer: {
          select: {
            name: true,
            username: true,
            telegramId: true,
            creditBalance: true,
          },
        },
        booking: { select: { no: true } },
        modification: { select: { booking: { select: { no: true } } } },
      },
    });
    if (
      !payment ||
      payment.purpose === "topup" ||
      payment.status !== "confirmed" ||
      !payment.customer.telegramId
    ) {
      return;
    }

    const result = await sendTelegramMessage(
      payment.customer.telegramId,
      formatPaymentCredited(
        {
          ...payment,
          bookingNo:
            payment.booking?.no ?? payment.modification?.booking.no ?? null,
        },
        reason,
      ),
    );
    if (!result.ok) {
      console.error("[telegram] credited notice not sent", {
        tranId: payment.tranId,
        error: result.error,
      });
    }
  } catch (e) {
    console.error("[telegram] credited notice failed", {
      paymentId: paymentId.toString(),
      error: e instanceof Error ? e.message : e,
    });
  }
}
