import { beforeEach, describe, expect, it, vi } from "vitest";

const { modificationDb, creditLogDb, sendMock } = vi.hoisted(() => ({
  modificationDb: { findUnique: vi.fn() },
  creditLogDb: { findFirst: vi.fn() },
  sendMock: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { bookingModification: modificationDb, creditHistoryLog: creditLogDb },
}));
vi.mock("@/lib/telegram/bot", () => ({ sendTelegramMessage: sendMock }));

const { formatModificationRefund, notifyModificationRefund } = await import("./refund-notice");

// 03:30 UTC = 10:30 AM in Phnom Penh.
const REFUND = { amount: "6.00", balanceAfter: "6.00", createdAt: new Date("2026-10-01T03:30:00.000Z") };

function mod(over: Record<string, unknown> = {}) {
  return {
    status: "refunded",
    difference: "-6.00",
    newBookingId: BigInt(202),
    newBooking: {
      no: "GSC-0342",
      customer: { name: "Daemen Tang", username: "daemen", telegramId: "28120972" },
    },
    ...over,
  };
}

describe("formatModificationRefund", () => {
  it("renders the template", () => {
    expect(
      formatModificationRefund({
        bookingNo: "GSC-0342",
        customer: { name: "Daemen Tang", username: "daemen" },
        ...REFUND,
      }),
    ).toBe(
      [
        "💸 <b>CREDIT REFUNDED!</b>",
        "",
        "📋 <b>Refund Details:</b>",
        "🆔 Booking ID: GSC-0342",
        "👤 Customer: Daemen Tang",
        "",
        "💵 Refunded: $6.00",
        "📝 Reason: booking modification",
        "👛 New balance: $6.00",
        "📅 Date: October 1, 2026 at 10:30 AM",
        "",
        "✅ <i>Credits added to your GSC balance</i>",
      ].join("\n"),
    );
  });

  it("escapes the customer's name", () => {
    const text = formatModificationRefund({
      bookingNo: "GSC-1",
      customer: { name: "A<b>&", username: null },
      ...REFUND,
    });
    expect(text).toContain("👤 Customer: A&lt;b&gt;&amp;");
  });
});

describe("notifyModificationRefund", () => {
  beforeEach(() => {
    modificationDb.findUnique.mockReset();
    creditLogDb.findFirst.mockReset();
    sendMock.mockReset();
    sendMock.mockResolvedValue({ ok: true });
    creditLogDb.findFirst.mockResolvedValue(REFUND);
  });

  it("sends the booking's refund ledger row to the customer's Telegram", async () => {
    modificationDb.findUnique.mockResolvedValue(mod());

    await notifyModificationRefund(BigInt(900));

    expect(creditLogDb.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { bookingId: BigInt(202), action: "Booking modification refund" },
      }),
    );
    expect(sendMock).toHaveBeenCalledWith("28120972", expect.stringContaining("💵 Refunded: $6.00"));
  });

  it.each([
    ["not applied", { status: "pending" }],
    ["nothing was refunded", { difference: "5.00" }],
  ])("skips when %s", async (_label, over) => {
    modificationDb.findUnique.mockResolvedValue(mod(over));
    await notifyModificationRefund(BigInt(900));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("skips a customer with no Telegram account", async () => {
    modificationDb.findUnique.mockResolvedValue(
      mod({ newBooking: { no: "GSC-1", customer: { name: "X", username: null, telegramId: null } } }),
    );
    await notifyModificationRefund(BigInt(900));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("skips when the change has no replacement booking", async () => {
    modificationDb.findUnique.mockResolvedValue(mod({ newBooking: null }));
    await notifyModificationRefund(BigInt(900));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("skips when the refund isn't in the ledger", async () => {
    modificationDb.findUnique.mockResolvedValue(mod());
    creditLogDb.findFirst.mockResolvedValue(null);
    await notifyModificationRefund(BigInt(900));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    modificationDb.findUnique.mockRejectedValue(new Error("db down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyModificationRefund(BigInt(900))).resolves.toBeUndefined();
    err.mockRestore();
  });
});
