import { beforeEach, describe, expect, it, vi } from "vitest";

const { bookingDb, branchDb, sendMock } = vi.hoisted(() => ({
  bookingDb: { findUnique: vi.fn() },
  branchDb: { findFirst: vi.fn() },
  sendMock: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { booking: bookingDb, branch: branchDb },
}));
vi.mock("@/lib/telegram/bot", () => ({ sendTelegramMessage: sendMock }));

const {
  formatBookingConfirmation,
  formatBranchBookingNotice,
  formatBranchCancelNotice,
  formatBookingModified,
  notifyBookingModified,
  notifyBookingCancelled,
  notifyBookingConfirmed,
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
    creditPaid: 0,
    ...over,
  } as Parameters<typeof formatBookingConfirmation>[0];
}

describe("formatBookingConfirmation", () => {
  it("adds the customer's note, escaped, only when there is one", () => {
    expect(formatBookingConfirmation(data())).not.toContain("📝 Note");
    const text = formatBookingConfirmation({ ...data(), customerNote: "Need <2> rackets" });
    expect(text).toContain("💳 Payment: credits\n📝 Note: Need &lt;2&gt; rackets\n📊 Status: paid");
  });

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
      data({ paymentMethod: { code: "khqr" }, creditPaid: 15 }),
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
      creditHistoryLogs: [],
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

  it("reads a split's credit part off the booking's ledger debits", async () => {
    bookingDb.findUnique.mockResolvedValue(
      row({ paymentMethod: { code: "khqr" }, creditHistoryLogs: [{ amount: "-15.00" }] }),
    );

    await notifyBookingConfirmed(BigInt(9));

    expect(bookingDb.findUnique.mock.calls[0][0].select.creditHistoryLogs).toEqual({
      where: { amount: { lt: 0 } },
      select: { amount: true },
    });
    expect(sendMock).toHaveBeenCalledWith("28120972", expect.stringContaining("💳 Payment: credits + khqr"));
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

  it("adds the customer's note, escaped, only when there is one", () => {
    expect(formatBranchBookingNotice(branch())).not.toContain("📝 Note");
    const text = formatBranchBookingNotice(branch({ customerNote: "Please <b>coach</b> abc" }));
    expect(text).toContain("💳 Payment: credits\n📝 Note: Please &lt;b&gt;coach&lt;/b&gt; abc\n📊 Status: paid");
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
      branch({ paymentMethod: { code: "cash" }, creditPaid: 8 }),
    );
    expect(text).toContain("💳 Payment: credits + cash");
  });

  it("says pay later for what a Pay-later booking still owes", () => {
    expect(
      formatBranchBookingNotice(branch({ status: "unpaid", paymentMethod: null })),
    ).toContain("💳 Payment: pay later");
    expect(
      formatBranchBookingNotice(
        branch({ status: "unpaid", paymentMethod: null, creditPaid: 8 }),
      ),
    ).toContain("💳 Payment: credits + pay later");
  });

  it("shows an unknown source as stored, escaped", () => {
    expect(formatBranchBookingNotice(branch({ source: "Facebook <ad>" }))).toContain(
      "🧾 Source: Facebook &lt;ad&gt;",
    );
  });
});

/* Branch group notice for a Mini App self-cancel (2026-10-23): the NEW
 * BOOKING template with who cancelled, the refund and the reason. */
describe("formatBranchCancelNotice", () => {
  function cancelled(over: Record<string, unknown> = {}) {
    return {
      ...data(),
      status: "cancelled",
      refunded: 72,
      cancelReason: "Plans changed",
      cancelNote: "running late from work",
      ...over,
    } as Parameters<typeof formatBranchCancelNotice>[0];
  }

  it("fills the template with who cancelled, the refund and the reason", () => {
    expect(formatBranchCancelNotice(cancelled())).toBe(
      [
        "❌ <b>BOOKING CANCELLED!</b>",
        "",
        "📋 <b>Booking Details:</b>",
        "🆔 Booking ID: GSC-0228",
        "👤 Customer: Daemen Tang",
        "📱 Telegram: @daemen",
        "🧾 Cancelled by: Customer (Mini App)",
        "",
        "🥎 Sport: Pickleball",
        "📍 Branch: Grand Sports — Phnom Penh",
        "📅 Date: September 26, 2026",
        "⏰ Time: 9:00 AM",
        "🏟 Court: Pickleball Court 1",
        "⏱️ Duration: 3 hour(s)",
        "💰 Price: $72.00",
        "💸 Refund: $72.00 to credit",
        '📝 Reason: Plans changed — "running late from work"',
        "📊 Status: cancelled",
      ].join("\n"),
    );
  });

  it("says $0.00 when nothing was refunded", () => {
    const lines = formatBranchCancelNotice(cancelled({ refunded: 0 })).split("\n");
    expect(lines).toContain("💸 Refund: $0.00");
  });

  it("shows only the reason when the customer left no note", () => {
    const lines = formatBranchCancelNotice(cancelled({ cancelNote: null })).split("\n");
    expect(lines).toContain("📝 Reason: Plans changed");
  });

  it("escapes the customer's note", () => {
    const text = formatBranchCancelNotice(
      cancelled({ cancelReason: "Other", cancelNote: "<b>late</b> & sorry" }),
    );
    expect(text).toContain('📝 Reason: Other — "&lt;b&gt;late&lt;/b&gt; &amp; sorry"');
  });
});

describe("notifyBookingCancelled", () => {
  beforeEach(() => {
    bookingDb.findUnique.mockReset();
    sendMock.mockReset();
    sendMock.mockResolvedValue({ ok: true });
  });

  // The cancel deletes the booking's slot rows, so the hours come from the
  // caller, not the lookup.
  const slots = ["18:00", "18:30"].map((t) => ({
    slotDate: new Date("2026-09-26T00:00:00.000Z"),
    hour: new Date(`1970-01-01T${t}:00.000Z`),
  }));

  function row(chatId: string | null = "-1001234") {
    const base = data();
    return {
      no: base.no,
      status: "cancelled",
      total: "10.00",
      customer: base.customer,
      court: { ...base.court, branch: { ...base.court.branch, bookingUpdateChatId: chatId } },
      cancelReason: "Plans changed",
      cancelNote: null,
    };
  }

  it("posts BOOKING CANCELLED to the branch group, with the hours it held", async () => {
    bookingDb.findUnique.mockResolvedValue(row());

    await notifyBookingCancelled(BigInt(9), { slots, refunded: 10 });

    expect(bookingDb.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: BigInt(9) } }),
    );
    expect(sendMock).toHaveBeenCalledTimes(1);
    const [chatId, text] = sendMock.mock.calls[0];
    expect(chatId).toBe("-1001234");
    expect(text).toContain("❌ <b>BOOKING CANCELLED!</b>");
    expect(text).toContain("⏰ Time: 6:00 PM");
    expect(text).toContain("⏱️ Duration: 1 hour(s)");
    expect(text).toContain("💸 Refund: $10.00 to credit");
  });

  it("sends nothing when the branch has no booking-update chat", async () => {
    bookingDb.findUnique.mockResolvedValue(row(null));
    await notifyBookingCancelled(BigInt(9), { slots, refunded: 10 });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("skips a booking that doesn't exist", async () => {
    bookingDb.findUnique.mockResolvedValue(null);
    await notifyBookingCancelled(BigInt(9), { slots, refunded: 10 });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("never throws — a failed send or lookup is only logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    bookingDb.findUnique.mockResolvedValue(row());
    sendMock.mockResolvedValue({ ok: false, error: "HTTP 403: bot is not a member" });
    await expect(notifyBookingCancelled(BigInt(9), { slots, refunded: 10 })).resolves.toBeUndefined();

    bookingDb.findUnique.mockRejectedValue(new Error("db down"));
    await expect(notifyBookingCancelled(BigInt(9), { slots, refunded: 10 })).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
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

describe("formatBookingModified", () => {
  const day = new Date("2026-09-26T00:00:00.000Z");
  const slots = (...t: string[]) =>
    t.map((x) => ({ slotDate: day, hour: new Date(`1970-01-01T${x}:00.000Z`) }));
  function modified(newTotal: string, oldTotal: string) {
    return {
      no: "GSC-0228",
      status: "paid",
      modifiedCount: 1,
      total: newTotal,
      customer: { name: "Daemen Tang", username: "daemen", telegramId: "28120972" },
      court: { code: "Court 2" },
      bookingSlots: slots("10:00", "10:30"),
      old: { total: oldTotal, court: { code: "Court 1" }, bookingSlots: slots("09:00", "09:30") },
    } as Parameters<typeof formatBookingModified>[0];
  }

  it("pay-more: says what was paid", () => {
    expect(formatBookingModified(modified("30.00", "20.00"))).toBe(
      [
        "🔄 <b>BOOKING MODIFIED!</b>",
        "",
        "🆔 Booking ID: GSC-0228",
        "👤 Customer: Daemen Tang",
        "📱 Telegram: @daemen",
        "🔁 Change 1 of 2",
        "",
        "⬅️ Was: Court 1, September 26, 2026, 9:00 AM–10:00 AM",
        "➡️ Now: Court 2, September 26, 2026, 10:00 AM–11:00 AM",
        "💰 Price: $30.00",
        "💳 Paid $10.00",
      ].join("\n"),
    );
  });

  it("cheaper: says what went back to credit", () => {
    const text = formatBookingModified(modified("12.50", "20.00"));
    expect(text).toContain("💸 $7.50 back to credit");
    expect(text).not.toContain("Paid");
  });

  it("ends with the customer's note, escaped; no line without one", () => {
    const text = formatBookingModified({ ...modified("20.00", "20.00"), customerNote: "Need <2> rackets" });
    expect(text.endsWith("📝 Note: Need &lt;2&gt; rackets")).toBe(true);
    expect(formatBookingModified(modified("20.00", "20.00"))).not.toContain("Note");
  });

  it("same price: no money line", () => {
    const text = formatBookingModified(modified("20.00", "20.00"));
    expect(text).not.toContain("Paid");
    expect(text).not.toContain("back to credit");
  });
});

describe("notifyBookingModified", () => {
  beforeEach(() => {
    bookingDb.findUnique.mockReset();
    sendMock.mockReset();
    sendMock.mockResolvedValue({ ok: true });
  });
  const found = (chat: string | null, telegramId: string | null = "28120972") => ({
    no: "GSC-1",
    status: "paid",
    modifiedCount: 1,
    total: "30.00",
    customer: { name: "A", username: null, telegramId },
    court: { code: "C2", courtType: { name: "Pickleball" }, branch: { name: "B", bookingUpdateChatId: chat } },
    bookingSlots: [{ slotDate: new Date("2026-09-26T00:00:00.000Z"), hour: new Date("1970-01-01T10:00:00.000Z") }],
    // The replaced row as the DB holds it after the change: no slots left,
    // its old session kept in previous_session.
    referenceBooking: {
      total: "20.00",
      court: { code: "C1" },
      bookingSlots: [],
      previousSession: { courtId: "1", courtCode: "C1", date: "2026-09-26", hours: ["09:00", "09:30"] },
    },
  });

  it("sends to the customer and the branch group", async () => {
    bookingDb.findUnique.mockResolvedValue(found("-100"));
    await notifyBookingModified(BigInt(2));
    expect(sendMock.mock.calls.map((c) => c[0]).sort()).toEqual(["-100", "28120972"]);
    expect(sendMock.mock.calls[0][1]).toContain("BOOKING MODIFIED");
    expect(bookingDb.findUnique.mock.calls[0][0].select.customerNote).toBe(true);
  });

  it("shows the old session from previous_session (the old row has no slots)", async () => {
    bookingDb.findUnique.mockResolvedValue(found("-100"));
    await notifyBookingModified(BigInt(2));
    const text = sendMock.mock.calls[0][1] as string;
    expect(text).toContain("Was: C1, September 26, 2026, 9:00 AM–10:00 AM");
    expect(text).toContain("Now: C2, September 26, 2026, 10:00 AM–10:30 AM");
    expect(bookingDb.findUnique.mock.calls[0][0].select.referenceBooking.select).toMatchObject({
      previousSession: true,
    });
  });

  it("falls back to the court alone when the old row has neither slots nor previous_session", async () => {
    const f = found("-100");
    bookingDb.findUnique.mockResolvedValue({
      ...f,
      referenceBooking: { ...f.referenceBooking, previousSession: null },
    });
    await notifyBookingModified(BigInt(2));
    expect(sendMock.mock.calls[0][1]).toContain("Was: C1\n");
  });

  it("never throws", async () => {
    bookingDb.findUnique.mockRejectedValue(new Error("db down"));
    await expect(notifyBookingModified(BigInt(2))).resolves.toBeUndefined();
  });
});
