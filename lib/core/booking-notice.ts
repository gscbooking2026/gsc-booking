import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/format";
import { dateToHHMM, hhmmTo12Hour } from "@/lib/time";
import { sendTelegramMessage } from "@/lib/telegram/bot";
import { MAX_BOOKING_MODIFICATIONS } from "@/lib/core/booking-modifications";
import { isDoneModification } from "@/lib/core/modification-status";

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
  court: { code: string; courtType: { name: string }; branch: { name: string } };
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
export function escapeHtml(value: string): string {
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
  const paid = paidWith(booking);
  return noticeLines(booking, {
    heading: "🚨 <b>NEW BOOKING CONFIRMED!</b>",
    paymentLine: `💳 Payment: ${PAYMENT_LABEL[paid]}`,
    footer: FOOTER[paid],
  });
}

/** 🏸 for badminton courts, 🥎 for everything else (pickleball). Court type
 *  names carry a size suffix ("Badminton-L"), so this matches the word
 *  anywhere in the name, any case. */
export function sportEmoji(courtTypeName: string): string {
  return /badminton/i.test(courtTypeName) ? "🏸" : "🥎";
}

/** The template's shared body: who, what, when, where, how much. */
function noticeLines(
  booking: Pick<BookingNoticeData, "no" | "status" | "total" | "customer" | "court" | "bookingSlots">,
  parts: { heading: string; paymentLine: string; footer: string },
): string {
  const slots = [...booking.bookingSlots].sort(
    (a, b) =>
      a.slotDate.getTime() - b.slotDate.getTime() ||
      a.hour.getTime() - b.hour.getTime(),
  );
  const first = slots[0];
  const hours = (slots.length * 30) / 60;
  const telegram = booking.customer.username
    ? `@${booking.customer.username}`
    : (booking.customer.telegramId ?? "—");

  return [
    parts.heading,
    "",
    "📋 <b>Booking Details:</b>",
    `🆔 Booking ID: ${escapeHtml(booking.no)}`,
    `👤 Customer: ${escapeHtml(booking.customer.name)}`,
    `📱 Telegram: ${escapeHtml(telegram)}`,
    "",
    `${sportEmoji(booking.court.courtType.name)} Sport: ${escapeHtml(booking.court.courtType.name)}`,
    `📍 Branch: ${escapeHtml(booking.court.branch.name)}`,
    `📅 Date: ${first ? longDate(first.slotDate) : "—"}`,
    `⏰ Time: ${first ? hhmmTo12Hour(dateToHHMM(first.hour)) : "—"}`,
    `🏟 Court: ${escapeHtml(booking.court.code)}`,
    `⏱️ Duration: ${Number.isInteger(hours) ? hours : hours.toFixed(1)} hour(s)`,
    `💰 Price: ${formatCurrency(booking.total.toString())}`,
    parts.paymentLine,
    `📊 Status: ${escapeHtml(booking.status)}`,
    "",
    `✅ <i>${parts.footer}</i>`,
  ].join("\n");
}

type ModificationNotice = {
  difference: { toString(): string } | number;
  creditApplied: { toString(): string } | number;
  bankDue: { toString(): string } | number;
};

/**
 * The message a customer gets after changing their booking (2026-09-26):
 * the confirmation template with the new session, headed BOOKING UPDATED,
 * and what the change cost or gave back.
 */
export function formatBookingUpdated(
  booking: Pick<BookingNoticeData, "no" | "status" | "total" | "customer" | "court" | "bookingSlots"> & {
    modificationCount: number;
  },
  change: ModificationNotice,
): string {
  const difference = Number(change.difference);
  let paymentLine: string;
  if (difference > 0) {
    const methods = [
      ...(Number(change.creditApplied) > 0 ? ["credits"] : []),
      ...(Number(change.bankDue) > 0 ? ["khqr"] : []),
    ];
    paymentLine = `💳 Paid difference: ${formatCurrency(String(difference))} (${methods.join(" + ")})`;
  } else if (difference < 0) {
    paymentLine = `💸 Refunded to credit: ${formatCurrency(String(-difference))}`;
  } else {
    paymentLine = `💳 Price difference: ${formatCurrency("0")}`;
  }
  return noticeLines(booking, {
    heading: "🔄 <b>BOOKING UPDATED!</b>",
    paymentLine,
    footer: `Booking updated — change ${booking.modificationCount} of ${MAX_BOOKING_MODIFICATIONS}`,
  });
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
          select: {
            code: true,
            courtType: { select: { name: true } },
            branch: { select: { name: true } },
          },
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
      booking.status !== "paid" ||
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

/**
 * Sends BOOKING UPDATED for an applied booking change — by its id (applied at
 * once) or its payment (applied at settlement). Best-effort and never throws,
 * like notifyBookingConfirmed.
 */
export async function notifyBookingModified(
  where: { id: bigint } | { paymentId: bigint },
): Promise<void> {
  try {
    const mod = await prisma.bookingModification.findUnique({
      where,
      select: {
        status: true,
        difference: true,
        creditApplied: true,
        bankDue: true,
        newBooking: {
          select: {
            no: true,
            status: true,
            total: true,
            createdBy: true,
            modificationCount: true,
            customer: { select: { name: true, username: true, telegramId: true } },
            court: {
              select: {
                code: true,
                courtType: { select: { name: true } },
                branch: { select: { name: true } },
              },
            },
            bookingSlots: { select: { slotDate: true, hour: true } },
          },
        },
      },
    });
    // The replacement booking the change produced (2026-10-16).
    const booking = mod?.newBooking;
    if (!mod || !isDoneModification(mod.status) || !booking?.customer.telegramId) return;

    const result = await sendTelegramMessage(
      booking.customer.telegramId,
      formatBookingUpdated(booking, mod),
    );
    if (!result.ok) {
      console.error("[telegram] booking update not sent", {
        bookingNo: booking.no,
        error: result.error,
      });
    }
  } catch (e) {
    console.error("[telegram] booking update failed", {
      where: JSON.stringify(where, (_k, v) =>
        typeof v === "bigint" ? v.toString() : v,
      ),
      error: e instanceof Error ? e.message : e,
    });
  }
}
