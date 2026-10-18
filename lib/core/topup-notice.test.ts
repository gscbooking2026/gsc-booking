import { beforeEach, describe, expect, it, vi } from "vitest";

const { paymentDb, sendMock } = vi.hoisted(() => ({
  paymentDb: { findUnique: vi.fn() },
  sendMock: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { payment: paymentDb } }));
vi.mock("@/lib/telegram/bot", () => ({ sendTelegramMessage: sendMock }));

const { formatTopUpSuccess, notifyTopUpSucceeded } = await import("./topup-notice");

function data(over: Record<string, unknown> = {}) {
  return {
    tranId: "GSC-TP-7K2Q",
    purpose: "topup",
    status: "confirmed",
    amount: "10.00",
    creditsGranted: "12.00",
    // 09:33 UTC = 4:33 PM in Phnom Penh.
    updatedAt: new Date("2026-09-29T09:33:00.000Z"),
    customer: {
      name: "Daemen Tang",
      username: "daemen",
      telegramId: "28120972",
      creditBalance: "42.00",
    },
    creditPackage: { name: "Starter" },
    ...over,
  } as Parameters<typeof formatTopUpSuccess>[0] & { purpose: string; status: string };
}

describe("formatTopUpSuccess", () => {
  it("renders the template", () => {
    expect(formatTopUpSuccess(data())).toBe(
      [
        "💰 <b>TOP-UP SUCCESSFUL!</b>",
        "",
        "📋 <b>Top-up Details:</b>",
        "🆔 Reference: GSC-TP-7K2Q",
        "👤 Customer: Daemen Tang",
        "📱 Telegram: @daemen",
        "",
        "📦 Package: Starter",
        "💵 Amount paid: $10.00",
        "🎁 Credits added: $12.00",
        "💳 Payment: khqr",
        "👛 New balance: $42.00",
        "📅 Date: September 29, 2026 at 4:33 PM",
        "",
        "✅ <i>Credits added to your GSC balance</i>",
      ].join("\n"),
    );
  });

  it("escapes names and drops the package line when there is none", () => {
    const text = formatTopUpSuccess(
      data({
        creditPackage: null,
        customer: { name: "A<b>&", username: null, telegramId: "1", creditBalance: "0" },
      }),
    );
    expect(text).toContain("👤 Customer: A&lt;b&gt;&amp;");
    expect(text).toContain("📱 Telegram: 1");
    expect(text).not.toContain("Package");
  });
});

describe("notifyTopUpSucceeded", () => {
  beforeEach(() => {
    paymentDb.findUnique.mockReset();
    sendMock.mockReset();
    sendMock.mockResolvedValue({ ok: true });
  });

  it("sends to the customer's Telegram", async () => {
    paymentDb.findUnique.mockResolvedValue(data());
    await notifyTopUpSucceeded(BigInt(1));
    expect(sendMock).toHaveBeenCalledWith("28120972", expect.stringContaining("TOP-UP SUCCESSFUL"));
  });

  it.each([
    ["not a top-up", { purpose: "booking" }],
    ["not confirmed", { status: "pending" }],
  ])("skips when %s", async (_label, over) => {
    paymentDb.findUnique.mockResolvedValue(data(over));
    await notifyTopUpSucceeded(BigInt(1));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("skips a customer with no Telegram account", async () => {
    paymentDb.findUnique.mockResolvedValue(
      data({ customer: { name: "X", username: null, telegramId: null, creditBalance: "0" } }),
    );
    await notifyTopUpSucceeded(BigInt(1));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    paymentDb.findUnique.mockRejectedValue(new Error("db down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyTopUpSucceeded(BigInt(1))).resolves.toBeUndefined();
    err.mockRestore();
  });
});
