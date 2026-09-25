# Telegram Booking Confirmation Message — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a Mini App booking is paid and confirmed, the bot sends the customer a confirmation message in the client's template.

**Architecture:** A never-throwing Bot API sender (`lib/telegram/bot.ts`), a pure message formatter plus a loader/notifier (`lib/core/booking-notice.ts`), and two awaited, non-throwing calls: in the customer bookings route when credits covered everything, and in `settlePayment` only when that call won the claim and confirmed a booking.

**Tech Stack:** Next.js 16 route handlers, Prisma, Vitest (node env, hand-rolled Prisma mocks), Telegram Bot API `sendMessage` (HTML parse mode).

**Spec:** `docs/superpowers/specs/2026-09-25-telegram-booking-confirmation-design.md`

## Global Constraints

- Mini App bookings only: skip when `booking.createdBy != null` (staff walk-in).
- Send only when the booking `status === "confirmed"` and `customer.telegramId` is set.
- Sender never throws; a failed send is `console.error`-logged and never changes a route's response or `settlePayment`'s result.
- Never log or return the bot token (it is in the request URL).
- `parse_mode: "HTML"`; every database value HTML-escaped (`&`, `<`, `>`).
- Date/time from `bookingSlots.slotDate`/`hour` (venue wall clock) formatted directly — never `toLocale*`.
- `settlePayment` notifies only on `settled === true && settledAs === "booking"`, after its `$transaction` commits.
- pnpm; `pnpm test`, `pnpm lint`, `npx tsc --noEmit -p .`. Do not commit (the user commits).

## Review Focus

1. Poll and ABA push-back racing on the same payment → exactly one message (only the claim winner). Pinned in Task 4.
2. A later poll of an already-settled booking → no second message. Pinned in Task 4.
3. Customer credited instead of booked (hold lapsed / balance spent) → no "confirmed" message. Pinned in Task 4.
4. Telegram 403 (user never started the bot) / network failure / timeout → booking and response unaffected. Pinned in Tasks 1 and 3.
5. A customer name containing `<`, `&` → message still delivered, text intact. Pinned in Task 2.

---

## File Structure

| File | Responsibility |
|---|---|
| `lib/telegram/bot.ts` (create) | `sendTelegramMessage(chatId, html)` |
| `lib/telegram/bot.test.ts` (create) | sender tests (fetch stubbed) |
| `lib/core/booking-notice.ts` (create) | `formatBookingConfirmation`, `notifyBookingConfirmed` |
| `lib/core/booking-notice.test.ts` (create) | formatter + notifier tests |
| `lib/core/payments.ts` (modify) | notify after a winning booking settlement |
| `lib/core/payments.test.ts` (modify) | settlePayment notify tests |
| `app/api/customer/bookings/route.ts` (modify) | notify when `bankDue === 0` |
| `app/api/customer/bookings/route.test.ts` (modify) | route notify tests |

---

### Task 1: Telegram sender

**Files:** Create `lib/telegram/bot.ts`, `lib/telegram/bot.test.ts`

**Interfaces — Produces:** `export async function sendTelegramMessage(chatId: string, html: string): Promise<{ ok: true } | { ok: false; error: string }>`

- [ ] **Step 1: Failing tests** — `lib/telegram/bot.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendTelegramMessage } from "./bot";

describe("sendTelegramMessage", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("posts an HTML message to the Bot API for the chat", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:abc");
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendTelegramMessage("555", "<b>hi</b>");

    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.telegram.org/bot123:abc/sendMessage");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      chat_id: "555",
      text: "<b>hi</b>",
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });
  });

  it("reports a Telegram refusal without throwing and without the token", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:abc");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response('{"ok":false,"description":"Forbidden: bot was blocked"}', { status: 403 }),
      ),
    );

    const result = await sendTelegramMessage("555", "x");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("403");
      expect(result.error).not.toContain("123:abc");
    }
  });

  it("reports a network failure or timeout without throwing", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:abc");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("The operation was aborted due to timeout")));

    await expect(sendTelegramMessage("555", "x")).resolves.toEqual({
      ok: false,
      error: "The operation was aborted due to timeout",
    });
  });

  it("does not call Telegram when no bot token is configured", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendTelegramMessage("555", "x");

    expect(result).toEqual({ ok: false, error: "TELEGRAM_BOT_TOKEN is not set" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run** `pnpm test lib/telegram/bot.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `lib/telegram/bot.ts`:

```ts
/**
 * Sends a message as the bot through the Telegram Bot API.
 *
 * Best-effort by contract: it never throws. A notification is a courtesy on
 * top of a booking or payment that has already been committed, so a
 * Telegram outage, a timeout, or a user who never started the bot (403) must
 * not fail the request that triggered it — callers log `error` and move on.
 * The token sits in the request URL, so it is never put in `error`.
 */
const SEND_TIMEOUT_MS = 5_000;

export async function sendTelegramMessage(
  chatId: string,
  html: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, error: "TELEGRAM_BOT_TOKEN is not set" };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: html,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { ok: false, error: `HTTP ${res.status}: ${body.slice(0, 200)}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
```

- [ ] **Step 4: Run** `pnpm test lib/telegram/bot.test.ts` — Expected: PASS (4).

---

### Task 2: Message formatter

**Files:** Create `lib/core/booking-notice.ts`, `lib/core/booking-notice.test.ts`

**Interfaces — Produces:**
- `export type BookingNoticeData = { no: string; status: string; total: { toString(): string } | number | string; customer: { name: string; username: string | null; telegramId: string | null }; court: { code: string; courtType: { name: string } }; bookingSlots: { slotDate: Date; hour: Date }[]; paymentMethod: { code: string } | null; paymentAllocations: { status: string; paymentMethod: { code: string } }[] }`
- `export function formatBookingConfirmation(booking: BookingNoticeData): string`

- [ ] **Step 1: Failing tests** — `lib/core/booking-notice.test.ts` (Task 3 appends to this file):

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const { bookingDb, sendMock } = vi.hoisted(() => ({
  bookingDb: { findUnique: vi.fn() },
  sendMock: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { booking: bookingDb } }));
vi.mock("@/lib/telegram/bot", () => ({ sendTelegramMessage: sendMock }));

const { formatBookingConfirmation } = await import("./booking-notice");

function data(over: Record<string, unknown> = {}) {
  return {
    no: "GSC-0228",
    status: "confirmed",
    total: "72.00",
    customer: { name: "Daemen Tang", username: "daemen", telegramId: "28120972" },
    court: { code: "Pickleball Court 1", courtType: { name: "Pickleball" } },
    bookingSlots: [
      // Out of order on purpose: the start is the earliest slot.
      { slotDate: new Date("2026-09-26T00:00:00.000Z"), hour: new Date("1970-01-01T10:00:00.000Z") },
      { slotDate: new Date("2026-09-26T00:00:00.000Z"), hour: new Date("1970-01-01T09:00:00.000Z") },
      ...["09:30", "10:30", "11:00", "11:30"].map((t) => ({
        slotDate: new Date("2026-09-26T00:00:00.000Z"),
        hour: new Date(`1970-01-01T${t}:00.000Z`),
      })),
    ],
    paymentMethod: { code: "credits" },
    paymentAllocations: [],
    ...over,
  } as Parameters<typeof formatBookingConfirmation>[0];
}

describe("formatBookingConfirmation", () => {
  it("fills the client's template", () => {
    const text = formatBookingConfirmation(data());

    expect(text).toBe(
      [
        "🚨 <b>NEW BOOKING CONFIRMED!</b>",
        "",
        "📋 <b>Booking Details:</b>",
        "🆔 Booking ID: GSC-0228",
        "👤 Customer: Daemen Tang",
        "📱 Telegram: @daemen",
        "",
        "🥎 Sport: Pickleball",
        "📅 Date: September 26, 2026",
        "⏰ Time: 09:00",
        "🏟 Court: Pickleball Court 1",
        "⏱ Duration: 3 hour(s)",
        "💰 Price: $72.00",
        "💳 Payment: credits",
        "📊 Status: confirmed",
        "",
        "✅ <i>Booking confirmed with GSC Credits</i>",
      ].join("\n"),
    );
  });

  it("shows the Telegram id when the customer has no username", () => {
    const text = formatBookingConfirmation(
      data({ customer: { name: "A", username: null, telegramId: "28120972" } }),
    );
    expect(text).toContain("📱 Telegram: 28120972");
  });

  it("says ABA PayWay for a booking paid by KHQR", () => {
    const text = formatBookingConfirmation(data({ paymentMethod: { code: "khqr" } }));
    expect(text).toContain("💳 Payment: khqr");
    expect(text).toContain("✅ <i>Booking confirmed with ABA PayWay</i>");
  });

  it("names both for a credit + ABA split", () => {
    const text = formatBookingConfirmation(
      data({
        paymentMethod: { code: "khqr" },
        paymentAllocations: [
          { status: "confirmed", paymentMethod: { code: "credits" } },
          { status: "confirmed", paymentMethod: { code: "khqr" } },
        ],
      }),
    );
    expect(text).toContain("💳 Payment: credits + khqr");
    expect(text).toContain("✅ <i>Booking confirmed with GSC Credits + ABA PayWay</i>");
  });

  it("shows half hours in the duration", () => {
    const slots = ["18:00", "18:30", "19:00"].map((t) => ({
      slotDate: new Date("2026-09-26T00:00:00.000Z"),
      hour: new Date(`1970-01-01T${t}:00.000Z`),
    }));
    const text = formatBookingConfirmation(data({ bookingSlots: slots }));
    expect(text).toContain("⏰ Time: 18:00");
    expect(text).toContain("⏱ Duration: 1.5 hour(s)");
  });

  it("escapes HTML in values from the database", () => {
    const text = formatBookingConfirmation(
      data({ customer: { name: "Tom & <Jerry>", username: null, telegramId: "1" } }),
    );
    expect(text).toContain("👤 Customer: Tom &amp; &lt;Jerry&gt;");
  });
});
```

- [ ] **Step 2: Run** `pnpm test lib/core/booking-notice.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `lib/core/booking-notice.ts`:

```ts
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/format";
import { dateToHHMM } from "@/lib/time";
import { sendTelegramMessage } from "@/lib/telegram/bot";

/** What the confirmation message needs from a booking. */
export type BookingNoticeData = {
  no: string;
  status: string;
  total: { toString(): string } | number | string;
  customer: { name: string; username: string | null; telegramId: string | null };
  court: { code: string; courtType: { name: string } };
  bookingSlots: { slotDate: Date; hour: Date }[];
  paymentMethod: { code: string } | null;
  paymentAllocations: { status: string; paymentMethod: { code: string } }[];
};

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** For Telegram's HTML parse mode: only these three are special. */
function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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
  khqr: "Booking confirmed with ABA PayWay",
  split: "Booking confirmed with GSC Credits + ABA PayWay",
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
    `⏰ Time: ${first ? dateToHHMM(first.hour) : "—"}`,
    `🏟 Court: ${escapeHtml(booking.court.code)}`,
    `⏱ Duration: ${Number.isInteger(hours) ? hours : hours.toFixed(1)} hour(s)`,
    `💰 Price: ${formatCurrency(booking.total.toString())}`,
    `💳 Payment: ${PAYMENT_LABEL[paid]}`,
    `📊 Status: ${escapeHtml(booking.status)}`,
    "",
    `✅ <i>${FOOTER[paid]}</i>`,
  ].join("\n");
}
```

- [ ] **Step 4: Run** `pnpm test lib/core/booking-notice.test.ts` — Expected: PASS (6). If the `$72.00` or `09:00` line differs, check `formatCurrency` / `dateToHHMM` output rather than changing the expected template.

---

### Task 3: Notifier

**Files:** Modify `lib/core/booking-notice.ts`, `lib/core/booking-notice.test.ts`

**Interfaces — Produces:** `export async function notifyBookingConfirmed(bookingId: bigint): Promise<void>` (never throws).

- [ ] **Step 1: Failing tests** — append to `lib/core/booking-notice.test.ts`, and change the import to `const { formatBookingConfirmation, notifyBookingConfirmed } = await import("./booking-notice");`:

```ts
describe("notifyBookingConfirmed", () => {
  beforeEach(() => {
    bookingDb.findUnique.mockReset();
    sendMock.mockReset();
    sendMock.mockResolvedValue({ ok: true });
  });

  function row(over: Record<string, unknown> = {}) {
    return { ...data(), createdBy: null, ...over };
  }

  it("sends the confirmation to the customer's Telegram chat", async () => {
    bookingDb.findUnique.mockResolvedValue(row());

    await notifyBookingConfirmed(BigInt(9));

    expect(bookingDb.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: BigInt(9) } }),
    );
    expect(sendMock).toHaveBeenCalledWith(
      "28120972",
      expect.stringContaining("🆔 Booking ID: GSC-0228"),
    );
  });

  it("skips a staff walk-in booking", async () => {
    bookingDb.findUnique.mockResolvedValue(row({ createdBy: BigInt(3) }));
    await notifyBookingConfirmed(BigInt(9));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("skips a booking that isn't confirmed", async () => {
    bookingDb.findUnique.mockResolvedValue(row({ status: "pending" }));
    await notifyBookingConfirmed(BigInt(9));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("skips a customer with no Telegram account", async () => {
    bookingDb.findUnique.mockResolvedValue(
      row({ customer: { name: "A", username: null, telegramId: null } }),
    );
    await notifyBookingConfirmed(BigInt(9));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("skips a booking that doesn't exist", async () => {
    bookingDb.findUnique.mockResolvedValue(null);
    await notifyBookingConfirmed(BigInt(9));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("never throws — a failed send or lookup is only logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    bookingDb.findUnique.mockResolvedValue(row());
    sendMock.mockResolvedValue({ ok: false, error: "HTTP 403: blocked" });
    await expect(notifyBookingConfirmed(BigInt(9))).resolves.toBeUndefined();

    bookingDb.findUnique.mockRejectedValue(new Error("db down"));
    await expect(notifyBookingConfirmed(BigInt(9))).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});
```

- [ ] **Step 2: Run** `pnpm test lib/core/booking-notice.test.ts` — Expected: FAIL (`notifyBookingConfirmed is not a function`).

- [ ] **Step 3: Implement** — append to `lib/core/booking-notice.ts`:

```ts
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
        court: { select: { code: true, courtType: { select: { name: true } } } },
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
```

- [ ] **Step 4: Run** `pnpm test lib/core/booking-notice.test.ts` — Expected: PASS (12).

---

### Task 4: Notify from `settlePayment`

**Files:** Modify `lib/core/payments.ts` (import; the final `return prisma.$transaction(` of `settlePayment`, ~line 578), `lib/core/payments.test.ts`

**Interfaces — Consumes:** `notifyBookingConfirmed(bookingId: bigint)` from `@/lib/core/booking-notice`.

- [ ] **Step 1: Failing tests** — in `lib/core/payments.test.ts`, add after the existing `vi.mock("@/lib/core/customers", …)` block:

```ts
const { notifyMock } = vi.hoisted(() => ({ notifyMock: vi.fn() }));
vi.mock("@/lib/core/booking-notice", () => ({ notifyBookingConfirmed: notifyMock }));
```

and append:

```ts
/* The Telegram confirmation is sent from settlePayment — both the poll and
 * the ABA push-back come through here — but only by the call that WON the
 * claim and confirmed a booking. The losing caller and every later poll also
 * report settledAs "booking" (already-settled path), so gating on that alone
 * would message the customer again on each poll. */
describe("settlePayment — Telegram booking confirmation", () => {
  beforeEach(() => {
    resetMocks();
    notifyMock.mockReset();
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0, apv: "APV1", total: 20, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
  });

  it("notifies once when this call confirms a booking", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9) }),
    );
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBe("booking");
    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(notifyMock).toHaveBeenCalledWith(BigInt(9));
  });

  it("does not notify when another caller already settled it", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9) }),
    );
    txPayment.updateMany.mockResolvedValue({ count: 0 });

    await settlePayment("TP-1");

    expect(notifyMock).not.toHaveBeenCalled();
  });

  it("does not notify when the customer was credited instead of booked", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9) }),
    );
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 0 });

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBe("credit");
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it("does not notify for a top-up", async () => {
    paymentDb.findUnique.mockResolvedValue(basePayment());
    txPayment.updateMany.mockResolvedValue({ count: 1 });

    await settlePayment("TP-1");

    expect(notifyMock).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run** `pnpm test lib/core/payments.test.ts -t "Telegram booking confirmation"` — Expected: the first test FAILS (notify not called); the three "does not notify" pass trivially (they are guards).

- [ ] **Step 3: Implement** in `lib/core/payments.ts`:

Add the import beside the other `@/lib/core/*` imports:

```ts
import { notifyBookingConfirmed } from "@/lib/core/booking-notice";
```

Replace the start of the final transaction in `settlePayment`:

```ts
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.payment.updateMany({
```

with:

```ts
  const result = await prisma.$transaction(async (tx) => {
    const claimed = await tx.payment.updateMany({
```

and the end of `settlePayment` (the transaction's closing `});` followed by the function's `}`):

```ts
      creditedReason: null as CreditedReason,
    };
  });
}
```

with:

```ts
      creditedReason: null as CreditedReason,
    };
  });

  // The Telegram confirmation, after the commit and only from the call that
  // won the claim and confirmed a booking (`settled`) — the poll and the ABA
  // push-back both land here, and the loser reports settledAs "booking" too.
  // notifyBookingConfirmed never throws, so the settlement result is
  // unaffected by Telegram.
  if (result.settled && result.settledAs === "booking" && payment.bookingId) {
    await notifyBookingConfirmed(payment.bookingId);
  }
  return result;
}
```

(Match the exact closing text with a single-occurrence replacement; if it isn't unique, anchor on the `settledAs: null as SettledAs,` return just above it.)

- [ ] **Step 4: Run** `pnpm test lib/core/payments.test.ts` — Expected: PASS (all).

---

### Task 5: Notify from the credits-only booking route; full verification

**Files:** Modify `app/api/customer/bookings/route.ts`, `app/api/customer/bookings/route.test.ts`

- [ ] **Step 1: Failing tests** — in `route.test.ts`, add `notifyMock: vi.fn()` to the `vi.hoisted` block (destructure `notifyMock`) and add:

```ts
vi.mock("@/lib/core/booking-notice", () => ({ notifyBookingConfirmed: notifyMock }));
```

Append (reuse the file's `post`/`bookingBody` helpers and the `createCustomerBookingMock` resolved shape used by its existing tests):

```ts
/* A booking the promo + credits fully covered is confirmed in the request
 * itself, so the Telegram confirmation is sent here. One with a bank
 * remainder is still waiting for ABA — settlePayment sends its message. */
describe("POST /api/customer/bookings — Telegram confirmation", () => {
  beforeEach(() => {
    notifyMock.mockReset();
    requireCustomerMock.mockResolvedValue({ session: { customerId: "42" } });
  });

  it("notifies when credits covered the whole booking", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "confirmed",
      subTotal: 20, discountTotal: 0, total: 20, creditApplied: 20, bankDue: 0,
    });

    const res = await post(bookingBody());

    expect(res.status).toBe(201);
    expect(notifyMock).toHaveBeenCalledWith(BigInt(101));
  });

  it("does not notify while an ABA payment is still due", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "pending",
      subTotal: 20, discountTotal: 0, total: 20, creditApplied: 0, bankDue: 20,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-1", amount: 20, expiresAt: new Date("2026-09-25T12:10:00.000Z"),
    });

    await post(bookingBody());

    expect(notifyMock).not.toHaveBeenCalled();
  });
});
```

(If the file's existing tests set `requireCustomerMock` differently, copy their setup instead.)

- [ ] **Step 2: Run** `pnpm test app/api/customer/bookings/route.test.ts` — Expected: "notifies when credits covered…" FAILS.

- [ ] **Step 3: Implement** in `route.ts`: add `import { notifyBookingConfirmed } from "@/lib/core/booking-notice";`, and immediately before the final credits-only `return NextResponse.json({ booking: …, breakdown: { …, bankDue: 0 } }, { status: 201 });` add:

```ts
    // Promo + credits covered it all, so the booking is already confirmed
    // and committed — send the Telegram confirmation now. (An ABA booking's
    // message is sent by settlePayment once the payment lands.) Never
    // throws, so the response is unaffected.
    await notifyBookingConfirmed(booking.id);
```

- [ ] **Step 4: Full verification** — `npx tsc --noEmit -p . && pnpm lint && pnpm test`. Expected: all pass.

- [ ] **Step 5: Manual (user, sandbox):** book in the Mini App paying fully with credits → the bot message arrives; book with an ABA remainder, pay → exactly one message after the Mini App shows the receipt; check a customer who never started the bot gets none and the booking still works.
