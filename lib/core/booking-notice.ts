import { MAX_BOOKING_MODIFICATIONS, sessionSlots } from "@/lib/core/booking-versions";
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
  court: { code: string; courtType: { name: string }; branch: { name: string } };
  bookingSlots: { slotDate: Date; hour: Date }[];
  /** The non-credit method of a split, else `credits` or the one method. */
  paymentMethod: { code: string } | null;
  /** Credit spent on the booking (its ledger debits), 0 if none. */
  creditPaid: number;
  /** Add-on lines (2026-11-18); absent or empty = no Add-ons line. */
  bookingAddOns?: { name: string; quantity: number; hours?: unknown }[];
  /** What the customer typed when booking in the Mini App (2026-11-21). */
  customerNote?: string | null;
};

/** The branch group message (2026-10-22) also says where the booking came
 *  from — staff bookings post there too. */
export type BranchNoticeData = BookingNoticeData & { source: string };

/** The branch group message for a Mini App self-cancel (2026-10-23). The
 *  hours are the ones the booking held — the cancel deletes its slot rows. */
export type CancelNoticeData = Pick<
  BookingNoticeData,
  "no" | "status" | "total" | "customer" | "court" | "bookingSlots"
> & {
  /** Credit returned by the cancel, 0 if none. */
  refunded: number;
  cancelReason: string | null;
  cancelNote: string | null;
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

/** Whether part was paid with credit and the rest some other way. */
function isSplit(booking: BookingNoticeData): boolean {
  return booking.creditPaid > 0 && booking.paymentMethod?.code !== "credits";
}

function paidWith(booking: BookingNoticeData): PaidWith {
  if (isSplit(booking)) return "split";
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
    priceLines: [`💳 Payment: ${PAYMENT_LABEL[paid]}`, ...noteLine(booking)],
    footer: FOOTER[paid],
  });
}

/** The customer's note from the Mini App (2026-11-21), on the customer's
 *  confirmation and the branch group's NEW BOOKING — only when set. */
function noteLine(booking: Pick<BookingNoticeData, "customerNote">): string[] {
  return booking.customerNote ? [`📝 Note: ${escapeHtml(booking.customerNote)}`] : [];
}

const SOURCE_LABELS: Record<string, string> = {
  mini_app: "Mini App",
  walk_in: "Walk-in",
  phone_call: "Phone call",
};

/** How a booking was paid, for staff: every confirmed method, credit first,
 *  and "pay later" for what a staff Pay-later booking still owes. */
function branchPaymentLabel(booking: BranchNoticeData): string {
  const credit = booking.creditPaid > 0 ? ["credits"] : [];
  if (booking.status === "unpaid") return [...credit, "pay later"].join(" + ");
  if (isSplit(booking) && booking.paymentMethod) {
    return [...credit, booking.paymentMethod.code].join(" + ");
  }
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
    priceLines: [`💳 Payment: ${escapeHtml(branchPaymentLabel(booking))}`, ...noteLine(booking)],
  });
}

/**
 * The message a branch's Telegram group gets when a customer cancels from
 * the Mini App (2026-10-23) — the NEW BOOKING template with who cancelled,
 * what went back to their credit and why, in their own words if they left
 * a note.
 */
export function formatBranchCancelNotice(booking: CancelNoticeData): string {
  const refund = formatCurrency(booking.refunded);
  const reason = escapeHtml(booking.cancelReason ?? "—");
  return noticeLines(booking, {
    heading: "❌ <b>BOOKING CANCELLED!</b>",
    sourceLine: "🧾 Cancelled by: Customer (Mini App)",
    priceLines: [
      `💸 Refund: ${booking.refunded > 0 ? `${refund} to credit` : refund}`,
      `📝 Reason: ${booking.cancelNote ? `${reason} — "${escapeHtml(booking.cancelNote)}"` : reason}`,
    ],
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
  booking: Pick<
    BookingNoticeData,
    "no" | "status" | "total" | "customer" | "court" | "bookingSlots" | "bookingAddOns"
  >,
  parts: { heading: string; sourceLine?: string; priceLines: string[]; footer?: string },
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
    ...(booking.bookingAddOns?.length
      ? [
          `➕ Add-ons: ${booking.bookingAddOns
            // A per-hour line shows the hours charged (2026-11-18).
            .map((a) =>
              a.hours == null
                ? `${escapeHtml(a.name)} ×${a.quantity}`
                : `${escapeHtml(a.name)} ×${a.quantity} (${Number(a.hours)}h)`,
            )
            .join(", ")}`,
        ]
      : []),
    `💰 Price: ${formatCurrency(booking.total.toString())}`,
    ...parts.priceLines,
    `📊 Status: ${escapeHtml(booking.status)}`,
    ...(parts.footer ? ["", `✅ <i>${parts.footer}</i>`] : []),
  ].join("\n");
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
    const found = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        no: true,
        status: true,
        total: true,
        source: true,
        createdBy: true,
        customerNote: true,
        customer: { select: { name: true, username: true, telegramId: true } },
        court: {
          select: {
            code: true,
            courtType: { select: { name: true } },
            branch: { select: { name: true, bookingUpdateChatId: true } },
          },
        },
        bookingSlots: { select: { slotDate: true, hour: true } },
        bookingAddOns: { orderBy: { id: "asc" }, select: { name: true, quantity: true, hours: true } },
        paymentMethod: { select: { code: true } },
        creditHistoryLogs: { where: { amount: { lt: 0 } }, select: { amount: true } },
      },
    });
    if (!found) return;
    const booking = {
      ...found,
      no: found.no ?? "", // only bookings that have a number get a notice
      creditPaid: -found.creditHistoryLogs.reduce((sum, l) => sum + Number(l.amount), 0),
    };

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

/**
 * Posts BOOKING CANCELLED to the branch group after a customer cancels from
 * the Mini App (2026-10-23), when the branch has a booking-update chat set.
 * The customer gets no message — the Mini App already showed them the
 * cancel. Best-effort and never throws, like notifyBookingConfirmed: the
 * cancel (and any refund) has already committed.
 *
 * `slots` are the hours the booking held, read before the cancel — it
 * deletes the booking's slot rows to free the court.
 */
export async function notifyBookingCancelled(
  bookingId: bigint,
  cancelled: { slots: { slotDate: Date; hour: Date }[]; refunded: number },
): Promise<void> {
  try {
    const found = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        no: true,
        status: true,
        total: true,
        cancelReason: true,
        cancelNote: true,
        customer: { select: { name: true, username: true, telegramId: true } },
        court: {
          select: {
            code: true,
            courtType: { select: { name: true } },
            branch: { select: { name: true, bookingUpdateChatId: true } },
          },
        },
      },
    });
    const branchChat = found?.court.branch.bookingUpdateChatId;
    if (!found || !branchChat) return;

    await send(
      branchChat,
      formatBranchCancelNotice({
        ...found,
        no: found.no ?? "",
        bookingSlots: cancelled.slots,
        refunded: cancelled.refunded,
      }),
      { what: "branch cancel notice", bookingNo: found.no ?? "" },
    );
  } catch (e) {
    console.error("[telegram] branch cancel notice failed", {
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
export function telegramErrorHint(error: string): string {
  if (/chat not found|not a member|bot was kicked|Forbidden/i.test(error)) {
    return "The bot can't post in this chat. Add the bot to the group, then check the chat ID.";
  }
  const description = /"description":"([^"]+)"/.exec(error)?.[1];
  return `Telegram didn't accept the message: ${description ?? error}`;
}

/** One side of a booking change: where and when the booking was. */
type ChangeSide = {
  total: { toString(): string } | number | string;
  court: { code: string };
  bookingSlots: { slotDate: Date; hour: Date }[];
};

/** What the BOOKING MODIFIED message needs: the new version, the one it
 *  replaced, and which change this is. */
export type ModifyNoticeData = Pick<
  BookingNoticeData,
  "no" | "status" | "customer" | "court" | "customerNote"
> &
  ChangeSide & { modifiedCount: number; old: ChangeSide };

/** "Court 1, September 26, 2026, 9:00 AM–11:00 AM" from a booking's slots. */
function whenAndWhere(side: ChangeSide): string {
  const slots = [...side.bookingSlots].sort(
    (a, b) =>
      a.slotDate.getTime() - b.slotDate.getTime() || a.hour.getTime() - b.hour.getTime(),
  );
  const first = slots[0];
  const last = slots[slots.length - 1];
  if (!first || !last) return escapeHtml(side.court.code);
  // The slot's start is its hour; the session ends half an hour after the last.
  const endMinutes = last.hour.getUTCHours() * 60 + last.hour.getUTCMinutes() + 30;
  const end = `${String(Math.floor(endMinutes / 60) % 24).padStart(2, "0")}:${String(endMinutes % 60).padStart(2, "0")}`;
  return `${escapeHtml(side.court.code)}, ${longDate(first.slotDate)}, ${hhmmTo12Hour(dateToHHMM(first.hour))}–${hhmmTo12Hour(end)}`;
}

/**
 * BOOKING MODIFIED (2026-11-12), for the customer and the branch group: which
 * change this is, old → new, and the money — `Paid $x` when the new total is
 * higher, `$x back to credit` when lower, nothing when equal.
 */
export function formatBookingModified(booking: ModifyNoticeData): string {
  const due = Math.round((Number(booking.total) - Number(booking.old.total)) * 100) / 100;
  const telegram = booking.customer.username
    ? `@${booking.customer.username}`
    : (booking.customer.telegramId ?? "—");
  return [
    "🔄 <b>BOOKING MODIFIED!</b>",
    "",
    `🆔 Booking ID: ${escapeHtml(booking.no)}`,
    `👤 Customer: ${escapeHtml(booking.customer.name)}`,
    `📱 Telegram: ${escapeHtml(telegram)}`,
    `🔁 Change ${booking.modifiedCount} of ${MAX_BOOKING_MODIFICATIONS}`,
    "",
    `⬅️ Was: ${whenAndWhere(booking.old)}`,
    `➡️ Now: ${whenAndWhere(booking)}`,
    `💰 Price: ${formatCurrency(booking.total.toString())}`,
    ...(due > 0 ? [`💳 Paid ${formatCurrency(due)}`] : []),
    ...(due < 0 ? [`💸 ${formatCurrency(-due)} back to credit`] : []),
    ...noteLine(booking),
  ].join("\n");
}

/**
 * Sends BOOKING MODIFIED to the customer (if they have a Telegram account)
 * and to the branch group (if it has a booking-update chat) once a change has
 * been applied. Best-effort and never throws, like notifyBookingConfirmed.
 * `newBookingId` is the new version; the old one is its reference booking.
 */
export async function notifyBookingModified(newBookingId: bigint): Promise<void> {
  try {
    const slotsAndCourt = {
      total: true,
      bookingSlots: { select: { slotDate: true, hour: true } },
      previousSession: true,
      court: { select: { code: true } },
    } as const;
    const found = await prisma.booking.findUnique({
      where: { id: newBookingId },
      select: {
        no: true,
        status: true,
        modifiedCount: true,
        total: true,
        customerNote: true,
        customer: { select: { name: true, username: true, telegramId: true } },
        court: {
          select: {
            code: true,
            courtType: { select: { name: true } },
            branch: { select: { name: true, bookingUpdateChatId: true } },
          },
        },
        bookingSlots: { select: { slotDate: true, hour: true } },
        referenceBooking: { select: slotsAndCourt },
      },
    });
    if (!found || !found.referenceBooking) return;
    const { referenceBooking: old, ...rest } = found;
    // The replaced row gave up its slots when the change applied; the session
    // it held is kept on it as `previous_session`.
    const text = formatBookingModified({
      ...rest,
      no: rest.no ?? "",
      old: { total: old.total, court: old.court, bookingSlots: sessionSlots(old) },
    });

    const sends: Promise<void>[] = [];
    const customerChat = found.customer.telegramId;
    if (customerChat) {
      sends.push(send(customerChat, text, { what: "booking modified", bookingNo: found.no ?? "" }));
    }
    const branchChat = found.court.branch.bookingUpdateChatId;
    if (branchChat) {
      sends.push(send(branchChat, text, { what: "branch booking modified", bookingNo: found.no ?? "" }));
    }
    await Promise.all(sends);
  } catch (e) {
    console.error("[telegram] booking modified notice failed", {
      bookingId: newBookingId.toString(),
      error: e instanceof Error ? e.message : e,
    });
  }
}
