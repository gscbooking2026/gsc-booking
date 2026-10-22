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

/** The branch group message (2026-10-22) also says where the booking came
 *  from — staff bookings post there too. */
export type BranchNoticeData = BookingNoticeData & { source: string };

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

const SOURCE_LABELS: Record<string, string> = {
  mini_app: "Mini App",
  walk_in: "Walk-in",
  phone_call: "Phone call",
};

/** How a booking was paid, for staff: every confirmed method, credit first,
 *  and "pay later" for what a staff Pay-later booking still owes. */
function branchPaymentLabel(booking: BranchNoticeData): string {
  const confirmed = [
    ...new Set(
      booking.paymentAllocations
        .filter((a) => a.status === "confirmed")
        .map((a) => a.paymentMethod.code),
    ),
  ].sort((a, b) => Number(b === "credits") - Number(a === "credits"));
  if (booking.status === "unpaid") return [...confirmed, "pay later"].join(" + ");
  if (confirmed.length > 1) return confirmed.join(" + ");
  return booking.paymentMethod?.code ?? "—";
}

/**
 * The message a branch's Telegram group gets for every new booking at that
 * branch (2026-10-22) — the customer's template plus the source, without the
 * customer-facing footer. Mini App bookings once paid; staff bookings when
 * saved, Pay later included.
 */
export function formatBranchBookingNotice(booking: BranchNoticeData): string {
  return noticeLines(booking, {
    heading: "🚨 <b>NEW BOOKING!</b>",
    sourceLine: `🧾 Source: ${escapeHtml(SOURCE_LABELS[booking.source] ?? booking.source)}`,
    paymentLine: `💳 Payment: ${escapeHtml(branchPaymentLabel(booking))}`,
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
  parts: { heading: string; sourceLine?: string; paymentLine: string; footer?: string },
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
    ...(parts.sourceLine ? [parts.sourceLine] : []),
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
    ...(parts.footer ? ["", `✅ <i>${parts.footer}</i>`] : []),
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
 * Sends the messages for a booking that has just been made: the customer's
 * confirmation and the branch group's NEW BOOKING. Best-effort and never
 * throws: it runs after the booking/payment has committed, so any failure —
 * the lookup, or Telegram refusing (e.g. a user who never started the bot, or
 * a group the bot isn't in) — is logged and nothing else changes.
 *
 * The customer gets theirs for a paid Mini App booking with a Telegram
 * account; staff bookings don't message the customer. The branch group gets
 * every paid booking, and a staff Pay-later booking as `unpaid`, when its
 * branch has a booking-update chat set.
 */
export async function notifyBookingConfirmed(bookingId: bigint): Promise<void> {
  try {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        no: true,
        status: true,
        total: true,
        source: true,
        createdBy: true,
        customer: { select: { name: true, username: true, telegramId: true } },
        court: {
          select: {
            code: true,
            courtType: { select: { name: true } },
            branch: { select: { name: true, bookingUpdateChatId: true } },
          },
        },
        bookingSlots: { select: { slotDate: true, hour: true } },
        paymentMethod: { select: { code: true } },
        paymentAllocations: {
          select: { status: true, paymentMethod: { select: { code: true } } },
        },
      },
    });
    if (!booking) return;

    const sends: Promise<void>[] = [];
    const customerChat = booking.customer.telegramId;
    if (booking.createdBy == null && booking.status === "paid" && customerChat) {
      sends.push(
        send(customerChat, formatBookingConfirmation(booking), {
          what: "booking confirmation",
          bookingNo: booking.no,
        }),
      );
    }
    const branchChat = booking.court.branch.bookingUpdateChatId;
    if (
      branchChat &&
      (booking.status === "paid" ||
        (booking.createdBy != null && booking.status === "unpaid"))
    ) {
      sends.push(
        send(branchChat, formatBranchBookingNotice(booking), {
          what: "branch booking notice",
          bookingNo: booking.no,
        }),
      );
    }
    await Promise.all(sends);
  } catch (e) {
    console.error("[telegram] booking confirmation failed", {
      bookingId: bookingId.toString(),
      error: e instanceof Error ? e.message : e,
    });
  }
}

/** One send; a refusal is logged against the booking, never thrown. */
async function send(
  chatId: string,
  html: string,
  log: { what: string; bookingNo: string },
): Promise<void> {
  const result = await sendTelegramMessage(chatId, html);
  if (!result.ok) {
    console.error(`[telegram] ${log.what} not sent`, {
      bookingNo: log.bookingNo,
      error: result.error,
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

/** Why a branch test message didn't arrive, in words staff can act on. */
export type BranchTestResult = { ok: true } | { ok: false; status: number; error: string };

/**
 * "Send test" on a branch (2026-10-22): posts a short message to the branch's
 * saved booking-update chat, so staff can see the bot reaches the group
 * before a real booking depends on it. Unlike the booking notices this one
 * reports failure — telling staff why is the whole point of it.
 */
export async function sendBranchTestNotice(branchId: bigint): Promise<BranchTestResult> {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, deletedAt: null },
    select: { name: true, bookingUpdateChatId: true },
  });
  if (!branch) return { ok: false, status: 404, error: "Branch not found." };
  if (!branch.bookingUpdateChatId) {
    return { ok: false, status: 400, error: "Set a Booking Update Chat ID first." };
  }

  const result = await sendTelegramMessage(
    branch.bookingUpdateChatId,
    [
      "✅ <b>Test message</b>",
      "",
      `New bookings for <b>${escapeHtml(branch.name)}</b> will be posted in this chat.`,
    ].join("\n"),
  );
  if (result.ok) return result;
  return { ok: false, status: 502, error: telegramErrorHint(result.error) };
}

/** Telegram's refusals as the fix staff need. The bot not being in the group
 *  answers "chat not found" (400) or "bot is not a member"/"bot was kicked"
 *  (403); the raw reason is kept for anything else. */
function telegramErrorHint(error: string): string {
  if (/chat not found|not a member|bot was kicked|Forbidden/i.test(error)) {
    return "The bot can't post in this chat. Add the bot to the group, then check the chat ID.";
  }
  const description = /"description":"([^"]+)"/.exec(error)?.[1];
  return `Telegram didn't accept the message: ${description ?? error}`;
}
