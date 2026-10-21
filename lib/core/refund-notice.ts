import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/format";
import { sendTelegramMessage } from "@/lib/telegram/bot";
import { escapeHtml } from "@/lib/core/booking-notice";
import { MODIFICATION_REFUND_ACTION } from "@/lib/core/booking-modifications";

/** What the refund message needs: the booking and its refund ledger row. */
export type RefundNoticeData = {
  bookingNo: string;
  customer: { name: string; username: string | null };
  amount: { toString(): string } | number | string;
  balanceAfter: { toString(): string } | number | string;
  createdAt: Date | null;
};

/** "October 1, 2026 at 10:30 AM" on the venue's clock, never the server's. */
const REFUNDED_AT = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Phnom_Penh",
  year: "numeric",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/**
 * The message a Mini App customer receives when a cheaper booking change
 * gives money back to their credit (2026-10-01) — sent on top of BOOKING
 * UPDATED, in TOP-UP SUCCESSFUL's layout (topup-notice.ts). Telegram HTML;
 * every value from the database is escaped.
 */
export function formatModificationRefund(refund: RefundNoticeData): string {
  return [
    "💸 <b>CREDIT REFUNDED!</b>",
    "",
    "📋 <b>Refund Details:</b>",
    `🆔 Booking ID: ${escapeHtml(refund.bookingNo)}`,
    `👤 Customer: ${escapeHtml(refund.customer.name)}`,
    "",
    `💵 Refunded: ${formatCurrency(refund.amount.toString())}`,
    "📝 Reason: booking modification",
    `👛 New balance: ${formatCurrency(refund.balanceAfter.toString())}`,
    `📅 Date: ${refund.createdAt ? REFUNDED_AT.format(refund.createdAt) : "—"}`,
    "",
    "✅ <i>Credits added to your GSC balance</i>",
  ].join("\n");
}

/**
 * Sends CREDIT REFUNDED for an applied booking change that refunded credit.
 * The amount, balance and time come from the refund's own ledger row (linked
 * to the booking), so the message states exactly what was credited.
 * Best-effort and never throws, like notifyBookingModified: it runs after the
 * change has committed. Skips changes that weren't applied or refunded
 * nothing, and customers with no Telegram account.
 */
export async function notifyModificationRefund(modificationId: bigint): Promise<void> {
  try {
    const mod = await prisma.bookingModification.findUnique({
      where: { id: modificationId },
      select: {
        status: true,
        difference: true,
        newBookingId: true,
        newBooking: {
          select: {
            no: true,
            customer: { select: { name: true, username: true, telegramId: true } },
          },
        },
      },
    });
    if (
      !mod ||
      mod.status !== "refunded" ||
      Number(mod.difference) >= 0 ||
      !mod.newBookingId ||
      !mod.newBooking?.customer.telegramId
    ) {
      return;
    }

    // The refund is logged on the replacement booking, in the same
    // transaction that marked the change applied (2026-10-16).
    const refund = await prisma.creditHistoryLog.findFirst({
      where: { bookingId: mod.newBookingId, action: MODIFICATION_REFUND_ACTION },
      orderBy: { id: "desc" },
      select: { amount: true, balanceAfter: true, createdAt: true },
    });
    if (!refund) return;

    const result = await sendTelegramMessage(
      mod.newBooking.customer.telegramId,
      formatModificationRefund({
        bookingNo: mod.newBooking.no,
        customer: mod.newBooking.customer,
        ...refund,
      }),
    );
    if (!result.ok) {
      console.error("[telegram] refund notice not sent", {
        bookingNo: mod.newBooking.no,
        error: result.error,
      });
    }
  } catch (e) {
    console.error("[telegram] refund notice failed", {
      modificationId: modificationId.toString(),
      error: e instanceof Error ? e.message : e,
    });
  }
}
