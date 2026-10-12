import { beforeEach, describe, expect, it, vi } from "vitest";

const { paymentDb, sendMock } = vi.hoisted(() => ({
  paymentDb: { findUnique: vi.fn() },
  sendMock: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { payment: paymentDb } }));
vi.mock("@/lib/telegram/bot", () => ({ sendTelegramMessage: sendMock }));

const { formatPaymentCredited, notifyPaymentCredited } = await import(
  "./credit-notice"
);

function row(over: Record<string, unknown> = {}) {
  return {
    tranId: "GSC-BK-7K2Q",
    purpose: "booking",
    status: "confirmed",
    amount: "18.00",
    // 09:33 UTC = 4:33 PM in Phnom Penh.
    updatedAt: new Date("2026-10-12T09:33:00.000Z"),
    customer: {
      name: "Daemen Tang",
      username: "daemen",
      telegramId: "28120972",
      creditBalance: "44.70",
    },
    booking: { no: "BK-0042" },
    modification: null,
    ...over,
  };
}

/** The formatter's input: the row's fields, with the booking number
 *  already resolved. */
function notice(bookingNo: string | null, over: Record<string, unknown> = {}) {
  const r = row(over);
  return {
    tranId: r.tranId,
    amount: r.amount,
    updatedAt: r.updatedAt,
    customer: r.customer,
    bookingNo,
  };
}

describe("formatPaymentCredited", () => {
  it("renders the template with the hold-expired reason", () => {
    expect(formatPaymentCredited(notice("BK-0042"), "hold-expired")).toBe(
      [
        "💰 <b>PAYMENT ADDED AS CREDIT</b>",
        "",
        "📋 <b>Payment Details:</b>",
        "🆔 Reference: GSC-BK-7K2Q",
        "🎫 Booking: BK-0042",
        "👤 Customer: Daemen Tang",
        "📱 Telegram: @daemen",
        "",
        "💵 Amount paid: $18.00",
        "💳 Payment: khqr",
        "👛 New balance: $44.70",
        "📅 Date: October 12, 2026 at 4:33 PM",
        "",
        "ℹ️ <i>Your payment arrived after the court hold ran out, so the court was released and the amount was added to your GSC balance.</i>",
      ].join("\n"),
    );
  });

  it("says each reason, and asserts no cause for an unknown one", () => {
    const base = notice(null);
    expect(formatPaymentCredited(base, "balance-spent")).toContain(
      "used by another booking first",
    );
    expect(formatPaymentCredited(base, "change-unavailable")).toContain(
      "your booking stays as it was",
    );
    const unknown = formatPaymentCredited(base, null);
    expect(unknown).toContain("Your payment was added to your GSC balance.");
    expect(unknown).not.toContain("🎫 Booking");
  });

  it("escapes names", () => {
    const text = formatPaymentCredited(
      notice(null, {
        customer: { name: "A<b>&", username: null, telegramId: "1", creditBalance: "0" },
      }),
      null,
    );
    expect(text).toContain("👤 Customer: A&lt;b&gt;&amp;");
    expect(text).toContain("📱 Telegram: 1");
  });
});

describe("notifyPaymentCredited", () => {
  beforeEach(() => {
    paymentDb.findUnique.mockReset();
    sendMock.mockReset().mockResolvedValue({ ok: true });
  });

  it("sends to the customer, with the booking number", async () => {
    paymentDb.findUnique.mockResolvedValue(row());
    await notifyPaymentCredited(BigInt(1), "hold-expired");
    expect(sendMock).toHaveBeenCalledWith(
      "28120972",
      expect.stringContaining("🎫 Booking: BK-0042"),
    );
  });

  it("finds the booking number through a change payment", async () => {
    paymentDb.findUnique.mockResolvedValue(
      row({ purpose: "modification", booking: null, modification: { booking: { no: "BK-0099" } } }),
    );
    await notifyPaymentCredited(BigInt(1), "change-unavailable");
    expect(sendMock).toHaveBeenCalledWith(
      "28120972",
      expect.stringContaining("🎫 Booking: BK-0099"),
    );
  });

  it.each([
    ["a top-up", { purpose: "topup" }],
    ["an unconfirmed payment", { status: "pending" }],
    ["a customer without Telegram", { customer: { ...row().customer, telegramId: null } }],
  ])("skips %s", async (_label, over) => {
    paymentDb.findUnique.mockResolvedValue(row(over));
    await notifyPaymentCredited(BigInt(1), "hold-expired");
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    paymentDb.findUnique.mockRejectedValue(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyPaymentCredited(BigInt(1), null)).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
