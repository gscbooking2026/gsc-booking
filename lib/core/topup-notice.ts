import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/format";
import { sendTelegramMessage } from "@/lib/telegram/bot";
import { escapeHtml } from "@/lib/core/booking-notice";

/** What the top-up message needs from a settled payment. */
export type TopUpNoticeData = {
  tranId: string;
  amount: { toString(): string } | number | string;
  creditsGranted: { toString(): string } | number | string | null;
  updatedAt: Date | null;
  customer: {
    name: string;
    username: string | null;
    telegramId: string | null;
    creditBalance: { toString(): string } | number | string;
  };
  creditPackage: { name: string } | null;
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

/**
 * The message a Mini App customer receives from the bot once an ABA top-up
 * has settled (2026-09-29) — the booking confirmation's layout and tone
 * (booking-notice.ts). Telegram HTML; every value from the database is
 * escaped.
 */
export function formatTopUpSuccess(payment: TopUpNoticeData): string {
  const telegram = payment.customer.username
    ? `@${payment.customer.username}`
    : (payment.customer.telegramId ?? "—");
  return [
    "💰 <b>TOP-UP SUCCESSFUL!</b>",
    "",
    "📋 <b>Top-up Details:</b>",
    `🆔 Reference: ${escapeHtml(payment.tranId)}`,
    `👤 Customer: ${escapeHtml(payment.customer.name)}`,
    `📱 Telegram: ${escapeHtml(telegram)}`,
    "",
    ...(payment.creditPackage
      ? [`📦 Package: ${escapeHtml(payment.creditPackage.name)}`]
      : []),
    `💵 Amount paid: ${formatCurrency(payment.amount.toString())}`,
    `🎁 Credits added: ${formatCurrency(String(payment.creditsGranted ?? 0))}`,
    "💳 Payment: khqr",
    `👛 New balance: ${formatCurrency(payment.customer.creditBalance.toString())}`,
    `📅 Date: ${payment.updatedAt ? PAID_AT.format(payment.updatedAt) : "—"}`,
    "",
    "✅ <i>Credits added to your GSC balance</i>",
  ].join("\n");
}

/**
 * Sends TOP-UP SUCCESSFUL for a top-up that has just settled. Best-effort and
 * never throws, like notifyBookingConfirmed: it runs after the credits have
 * committed, so a failed lookup or Telegram refusing (e.g. a customer who
 * never started the bot) is logged and nothing else changes. Skips anything
 * that isn't a confirmed top-up, and customers with no Telegram account.
 */
export async function notifyTopUpSucceeded(paymentId: bigint): Promise<void> {
  try {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        tranId: true,
        purpose: true,
        status: true,
        amount: true,
        creditsGranted: true,
        updatedAt: true,
        customer: {
          select: {
            name: true,
            username: true,
            telegramId: true,
            creditBalance: true,
          },
        },
        creditPackage: { select: { name: true } },
      },
    });
    if (
      !payment ||
      payment.purpose !== "topup" ||
      payment.status !== "confirmed" ||
      !payment.customer.telegramId
    ) {
      return;
    }

    const result = await sendTelegramMessage(
      payment.customer.telegramId,
      formatTopUpSuccess(payment),
    );
    if (!result.ok) {
      console.error("[telegram] top-up notice not sent", {
        tranId: payment.tranId,
        error: result.error,
      });
    }
  } catch (e) {
    console.error("[telegram] top-up notice failed", {
      paymentId: paymentId.toString(),
      error: e instanceof Error ? e.message : e,
    });
  }
}
