import { beforeEach, describe, expect, it, vi } from "vitest";

const { bookingDb, branchDb, modificationDb, sendMock } = vi.hoisted(() => ({
  bookingDb: { findUnique: vi.fn() },
  branchDb: { findFirst: vi.fn() },
  modificationDb: { findUnique: vi.fn() },
  sendMock: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { booking: bookingDb, branch: branchDb, bookingModification: modificationDb },
}));
vi.mock("@/lib/telegram/bot", () => ({ sendTelegramMessage: sendMock }));

const {
  formatBookingConfirmation,
  formatBookingUpdated,
  formatBranchBookingNotice,
  notifyBookingConfirmed,
  notifyBookingModified,
  sendBranchTestNotice,
} = await import("./booking-notice");

function data(over: Record<string, unknown> = {}) {
  return {
    no: "GSC-0228",
    status: "paid",
    total: "72.00",
    customer: { name: "Daemen Tang", username: "daemen", telegramId: "28120972" },
    court: {
      code: "Pickleball Court 1",
      courtType: { name: "Pickleball" },
      branch: { name: "Grand Sports — Phnom Penh" },
    },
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
        "📍 Branch: Grand Sports — Phnom Penh",
        "📅 Date: September 26, 2026",
        "⏰ Time: 9:00 AM",
        "🏟 Court: Pickleball Court 1",
        "⏱️ Duration: 3 hour(s)",
        "💰 Price: $72.00",
        "💳 Payment: credits",
        "📊 Status: paid",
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

  it("says KHQR for a booking paid by KHQR", () => {
    const text = formatBookingConfirmation(data({ paymentMethod: { code: "khqr" } }));
    expect(text).toContain("💳 Payment: khqr");
    expect(text).toContain("✅ <i>Booking confirmed with KHQR</i>");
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
    expect(text).toContain("✅ <i>Booking confirmed with GSC Credits + KHQR</i>");
  });

  it("shows half hours in the duration", () => {
    const slots = ["18:00", "18:30", "19:00"].map((t) => ({
      slotDate: new Date("2026-09-26T00:00:00.000Z"),
      hour: new Date(`1970-01-01T${t}:00.000Z`),
    }));
    const text = formatBookingConfirmation(data({ bookingSlots: slots }));
    expect(text).toContain("⏰ Time: 6:00 PM");
    expect(text).toContain("⏱️ Duration: 1.5 hour(s)");
  });

  it("uses 🏸 for a badminton court type, whatever its suffix or case", () => {
    const text = formatBookingConfirmation(
      data({
        court: {
          code: "Badminton Court 1",
          courtType: { name: "badminton-L" },
          branch: { name: "Grand Sports — Phnom Penh" },
        },
      }),
    );
    expect(text).toContain("🏸 Sport: badminton-L");
    expect(text).not.toContain("🥎");
  });

  it("escapes HTML in values from the database", () => {
    const text = formatBookingConfirmation(
      data({ customer: { name: "Tom & <Jerry>", username: null, telegramId: "1" } }),
    );
    expect(text).toContain("👤 Customer: Tom &amp; &lt;Jerry&gt;");
  });
});

describe("notifyBookingConfirmed", () => {
  beforeEach(() => {
    bookingDb.findUnique.mockReset();
    sendMock.mockReset();
    sendMock.mockResolvedValue({ ok: true });
  });

  function row(over: Record<string, unknown> = {}, chatId: string | null = null) {
    const base = data();
    return {
      ...base,
      source: "mini_app",
      createdBy: null,
      court: { ...base.court, branch: { ...base.court.branch, bookingUpdateChatId: chatId } },
      ...over,
    };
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

  it("skips a booking that isn't paid", async () => {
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

  it("also posts NEW BOOKING to the branch group", async () => {
    bookingDb.findUnique.mockResolvedValue(row({}, "-1001234"));
    await notifyBookingConfirmed(BigInt(9));
    expect(sendMock).toHaveBeenCalledTimes(2);
    expect(sendMock).toHaveBeenCalledWith("28120972", expect.stringContaining("NEW BOOKING CONFIRMED!"));
    expect(sendMock).toHaveBeenCalledWith("-1001234", expect.stringContaining("🚨 <b>NEW BOOKING!</b>"));
  });

  it("posts a staff booking to the group only — never to the customer", async () => {
    bookingDb.findUnique.mockResolvedValue(
      row({ createdBy: BigInt(3), source: "walk_in" }, "-1001234"),
    );
    await notifyBookingConfirmed(BigInt(9));
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith("-1001234", expect.stringContaining("🧾 Source: Walk-in"));
  });

  it("posts a staff Pay-later booking to the group as unpaid", async () => {
    bookingDb.findUnique.mockResolvedValue(
      row({ createdBy: BigInt(3), source: "phone_call", status: "unpaid", paymentMethod: null }, "-1001234"),
    );
    await notifyBookingConfirmed(BigInt(9));
    expect(sendMock).toHaveBeenCalledWith("-1001234", expect.stringContaining("📊 Status: unpaid"));
  });

  it("never posts a Mini App booking still waiting on ABA", async () => {
    bookingDb.findUnique.mockResolvedValue(row({ status: "pending" }, "-1001234"));
    await notifyBookingConfirmed(BigInt(9));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("still messages the customer when the group send fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    sendMock.mockImplementation(async (chatId: string) =>
      chatId === "-1001234" ? { ok: false, error: "HTTP 403: bot is not a member" } : { ok: true },
    );
    bookingDb.findUnique.mockResolvedValue(row({}, "-1001234"));
    await expect(notifyBookingConfirmed(BigInt(9))).resolves.toBeUndefined();
    expect(sendMock).toHaveBeenCalledWith("28120972", expect.any(String));
    expect(log).toHaveBeenCalledWith(
      "[telegram] branch booking notice not sent",
      expect.objectContaining({ bookingNo: "GSC-0228" }),
    );
    log.mockRestore();
  });
});

/* Branch group notice (2026-10-22): every new booking at a branch, staff
 * ones included, in the customer's template plus its source. */
describe("formatBranchBookingNotice", () => {
  function branch(over: Record<string, unknown> = {}) {
    return { ...data(), source: "mini_app", ...over } as Parameters<typeof formatBranchBookingNotice>[0];
  }

  it("fills the template with the source and no customer footer", () => {
    expect(formatBranchBookingNotice(branch())).toBe(
      [
        "🚨 <b>NEW BOOKING!</b>",
        "",
        "📋 <b>Booking Details:</b>",
        "🆔 Booking ID: GSC-0228",
        "👤 Customer: Daemen Tang",
        "📱 Telegram: @daemen",
        "🧾 Source: Mini App",
        "",
        "🥎 Sport: Pickleball",
        "📍 Branch: Grand Sports — Phnom Penh",
        "📅 Date: September 26, 2026",
        "⏰ Time: 9:00 AM",
        "🏟 Court: Pickleball Court 1",
        "⏱️ Duration: 3 hour(s)",
        "💰 Price: $72.00",
        "💳 Payment: credits",
        "📊 Status: paid",
      ].join("\n"),
    );
  });

  it("names the counter method of a staff booking", () => {
    const text = formatBranchBookingNotice(
      branch({ source: "phone_call", paymentMethod: { code: "cash" } }),
    );
    expect(text).toContain("🧾 Source: Phone call");
    expect(text).toContain("💳 Payment: cash");
  });

  it("names both halves of a counter split, credit first", () => {
    const text = formatBranchBookingNotice(
      branch({
        paymentMethod: { code: "credits" },
        paymentAllocations: [
          { status: "confirmed", paymentMethod: { code: "cash" } },
          { status: "confirmed", paymentMethod: { code: "credits" } },
        ],
      }),
    );
    expect(text).toContain("💳 Payment: credits + cash");
  });

  it("says pay later for what a Pay-later booking still owes", () => {
    expect(
      formatBranchBookingNotice(branch({ status: "unpaid", paymentMethod: null })),
    ).toContain("💳 Payment: pay later");
    expect(
      formatBranchBookingNotice(
        branch({
          status: "unpaid",
          paymentMethod: { code: "credits" },
          paymentAllocations: [{ status: "confirmed", paymentMethod: { code: "credits" } }],
        }),
      ),
    ).toContain("💳 Payment: credits + pay later");
  });

  it("shows an unknown source as stored, escaped", () => {
    expect(formatBranchBookingNotice(branch({ source: "Facebook <ad>" }))).toContain(
      "🧾 Source: Facebook &lt;ad&gt;",
    );
  });
});

/* Booking modifications (2026-09-26): after a change is applied the customer
 * gets the same template headed BOOKING UPDATED, with what they paid or got
 * back for the change. */
describe("formatBookingUpdated", () => {
  const booking = { ...data(), modificationCount: 1 };

  it("shows the new session and the paid difference", () => {
    const text = formatBookingUpdated(booking, { difference: 12, creditApplied: 5, bankDue: 7 });

    expect(text).toBe(
      [
        "🔄 <b>BOOKING UPDATED!</b>",
        "",
        "📋 <b>Booking Details:</b>",
        "🆔 Booking ID: GSC-0228",
        "👤 Customer: Daemen Tang",
        "📱 Telegram: @daemen",
        "",
        "🥎 Sport: Pickleball",
        "📍 Branch: Grand Sports — Phnom Penh",
        "📅 Date: September 26, 2026",
        "⏰ Time: 9:00 AM",
        "🏟 Court: Pickleball Court 1",
        "⏱️ Duration: 3 hour(s)",
        "💰 Price: $72.00",
        "💳 Paid difference: $12.00 (credits + khqr)",
        "📊 Status: paid",
        "",
        "✅ <i>Booking updated — change 1 of 2</i>",
      ].join("\n"),
    );
  });

  it("names the one method that paid the difference", () => {
    expect(formatBookingUpdated(booking, { difference: 5, creditApplied: 5, bankDue: 0 })).toContain(
      "💳 Paid difference: $5.00 (credits)",
    );
    expect(formatBookingUpdated(booking, { difference: 7, creditApplied: 0, bankDue: 7 })).toContain(
      "💳 Paid difference: $7.00 (khqr)",
    );
  });

  it("shows a refund to credit for a cheaper change", () => {
    expect(formatBookingUpdated(booking, { difference: -8, creditApplied: 0, bankDue: 0 })).toContain(
      "💸 Refunded to credit: $8.00",
    );
  });

  it("says nothing was charged when the price is the same", () => {
    expect(formatBookingUpdated(booking, { difference: 0, creditApplied: 0, bankDue: 0 })).toContain(
      "💳 Price difference: $0.00",
    );
  });
});

describe("notifyBookingModified", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendMock.mockResolvedValue({ ok: true });
  });

  function applied(over: Record<string, unknown> = {}) {
    return {
      status: "refunded",
      difference: -8,
      creditApplied: 0,
      bankDue: 0,
      newBooking: { ...data(), createdBy: null, modificationCount: 1 },
      ...over,
    };
  }

  it("sends BOOKING UPDATED for an applied change, looked up by payment", async () => {
    modificationDb.findUnique.mockResolvedValue(applied());

    await notifyBookingModified({ paymentId: BigInt(55) });

    expect(modificationDb.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { paymentId: BigInt(55) } }),
    );
    expect(sendMock).toHaveBeenCalledWith("28120972", expect.stringContaining("BOOKING UPDATED"));
  });

  it("skips a change that wasn't applied", async () => {
    modificationDb.findUnique.mockResolvedValue(applied({ status: "credited" }));

    await notifyBookingModified({ id: BigInt(900) });

    expect(sendMock).not.toHaveBeenCalled();
  });

  it("skips a customer with no Telegram account", async () => {
    const m = applied();
    modificationDb.findUnique.mockResolvedValue({
      ...m,
      newBooking: { ...m.newBooking, customer: { ...m.newBooking.customer, telegramId: null } },
    });

    await notifyBookingModified({ id: BigInt(900) });

    expect(sendMock).not.toHaveBeenCalled();
  });

  it("skips when the change has no replacement booking", async () => {
    modificationDb.findUnique.mockResolvedValue(applied({ newBooking: null }));

    await notifyBookingModified({ id: BigInt(900) });

    expect(sendMock).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    modificationDb.findUnique.mockRejectedValue(new Error("db down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(notifyBookingModified({ id: BigInt(900) })).resolves.toBeUndefined();
    err.mockRestore();
  });
});

/* "Send test" on a branch (2026-10-22): unlike the notices, it reports why
 * a message didn't arrive. */
describe("sendBranchTestNotice", () => {
  beforeEach(() => {
    branchDb.findFirst.mockReset();
    sendMock.mockReset();
    sendMock.mockResolvedValue({ ok: true });
  });

  it("posts a test message to the branch's saved chat", async () => {
    branchDb.findFirst.mockResolvedValue({ name: "Tom & Co", bookingUpdateChatId: "-1001234" });

    await expect(sendBranchTestNotice(BigInt(1))).resolves.toEqual({ ok: true });
    expect(branchDb.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: BigInt(1), deletedAt: null } }),
    );
    expect(sendMock).toHaveBeenCalledWith("-1001234", expect.stringContaining("<b>Tom &amp; Co</b>"));
  });

  it("refuses a branch with no chat id, or no branch", async () => {
    branchDb.findFirst.mockResolvedValue({ name: "A", bookingUpdateChatId: null });
    await expect(sendBranchTestNotice(BigInt(1))).resolves.toMatchObject({ ok: false, status: 400 });

    branchDb.findFirst.mockResolvedValue(null);
    await expect(sendBranchTestNotice(BigInt(1))).resolves.toMatchObject({ ok: false, status: 404 });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("says to add the bot when Telegram can't reach the chat", async () => {
    branchDb.findFirst.mockResolvedValue({ name: "A", bookingUpdateChatId: "-1001234" });
    sendMock.mockResolvedValue({
      ok: false,
      error: 'HTTP 400: {"ok":false,"error_code":400,"description":"Bad Request: chat not found"}',
    });
    await expect(sendBranchTestNotice(BigInt(1))).resolves.toEqual({
      ok: false,
      status: 502,
      error: "The bot can't post in this chat. Add the bot to the group, then check the chat ID.",
    });
  });

  it("passes on any other Telegram reason", async () => {
    branchDb.findFirst.mockResolvedValue({ name: "A", bookingUpdateChatId: "-1001234" });
    sendMock.mockResolvedValue({
      ok: false,
      error: 'HTTP 429: {"ok":false,"error_code":429,"description":"Too Many Requests: retry after 5"}',
    });
    await expect(sendBranchTestNotice(BigInt(1))).resolves.toMatchObject({
      error: "Telegram didn't accept the message: Too Many Requests: retry after 5",
    });
  });
});
