import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/format";
import { dateToHHMM, hhmmTo12Hour } from "@/lib/time";
import { sendTelegramMessage } from "@/lib/telegram/bot";

/** What the confirmation message needs from a booking. */
export type BookingNoticeData = {
  no: string;
  status: string;
  total: { toString(): string } | number | string;
  customer: {
    name: string;
    username: string | null;
    telegramId: string | null;
  };
  court: { code: string; courtType: { name: string } };
  bookingSlots: { slotDate: Date; hour: Date }[];
  paymentMethod: { code: string } | null;
  paymentAllocations: { status: string; paymentMethod: { code: string } }[];
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** For Telegram's HTML parse mode: only these three are special. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** "2026-09-26" → "September 26, 2026", from the stored venue date — never
 *  through the server's locale or timezone. */
function longDate(slotDate: Date): string {
  const [y, m, d] = slotDate.toISOString().slice(0, 10).split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

type PaidWith = "credits" | "khqr" | "split";

function paidWith(booking: BookingNoticeData): PaidWith {
  const confirmed = new Set(
    booking.paymentAllocations
      .filter((a) => a.status === "confirmed")
      .map((a) => a.paymentMethod.code),
  );
  if (confirmed.has("credits") && confirmed.size > 1) return "split";
  return booking.paymentMethod?.code === "credits" ? "credits" : "khqr";
}

const PAYMENT_LABEL: Record<PaidWith, string> = {
  credits: "credits",
  khqr: "khqr",
  split: "credits + khqr",
};

const FOOTER: Record<PaidWith, string> = {
  credits: "Booking confirmed with GSC Credits",
  khqr: "Booking confirmed with KHQR",
  split: "Booking confirmed with GSC Credits + KHQR",
};

/**
 * The confirmation ("invoice") message a Mini App customer receives from the
 * bot, in the client's template (2026-09-25). Telegram HTML; every value
 * from the database is escaped.
 */
export function formatBookingConfirmation(booking: BookingNoticeData): string {
  const slots = [...booking.bookingSlots].sort(
    (a, b) =>
      a.slotDate.getTime() - b.slotDate.getTime() ||
      a.hour.getTime() - b.hour.getTime(),
  );
  const first = slots[0];
  const hours = (slots.length * 30) / 60;
  const paid = paidWith(booking);
  const telegram = booking.customer.username
    ? `@${booking.customer.username}`
    : (booking.customer.telegramId ?? "—");

  return [
    "🚨 <b>NEW BOOKING CONFIRMED!</b>",
    "",
    "📋 <b>Booking Details:</b>",
    `🆔 Booking ID: ${escapeHtml(booking.no)}`,
    `👤 Customer: ${escapeHtml(booking.customer.name)}`,
    `📱 Telegram: ${escapeHtml(telegram)}`,
    "",
    `🥎 Sport: ${escapeHtml(booking.court.courtType.name)}`,
    `📅 Date: ${first ? longDate(first.slotDate) : "—"}`,
    `⏰ Time: ${first ? hhmmTo12Hour(dateToHHMM(first.hour)) : "—"}`,
    `🏟 Court: ${escapeHtml(booking.court.code)}`,
    `⏱️ Duration: ${Number.isInteger(hours) ? hours : hours.toFixed(1)} hour(s)`,
    `💰 Price: ${formatCurrency(booking.total.toString())}`,
    `💳 Payment: ${PAYMENT_LABEL[paid]}`,
    `📊 Status: ${escapeHtml(booking.status)}`,
    "",
    `✅ <i>${FOOTER[paid]}</i>`,
  ].join("\n");
}

/**
 * Sends the confirmation message for a Mini App booking that has just been
 * confirmed. Best-effort and never throws: it runs after the booking/payment
 * has committed, so any failure — the lookup, or Telegram refusing (e.g. a
 * user who never started the bot) — is logged and nothing else changes.
 * Skips staff walk-ins, bookings that aren't confirmed, and customers with no
 * Telegram account.
 */
export async function notifyBookingConfirmed(bookingId: bigint): Promise<void> {
  try {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        no: true,
        status: true,
        total: true,
        createdBy: true,
        customer: { select: { name: true, username: true, telegramId: true } },
        court: {
          select: { code: true, courtType: { select: { name: true } } },
        },
        bookingSlots: { select: { slotDate: true, hour: true } },
        paymentMethod: { select: { code: true } },
        paymentAllocations: {
          select: { status: true, paymentMethod: { select: { code: true } } },
        },
      },
    });
    if (
      !booking ||
      booking.createdBy != null ||
      booking.status !== "confirmed" ||
      !booking.customer.telegramId
    ) {
      return;
    }

    const result = await sendTelegramMessage(
      booking.customer.telegramId,
      formatBookingConfirmation(booking),
    );
    if (!result.ok) {
      console.error("[telegram] booking confirmation not sent", {
        bookingNo: booking.no,
        error: result.error,
      });
    }
  } catch (e) {
    console.error("[telegram] booking confirmation failed", {
      bookingId: bookingId.toString(),
      error: e instanceof Error ? e.message : e,
    });
  }
}
