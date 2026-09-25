import { beforeEach, describe, expect, it, vi } from "vitest";

const { bookingDb, sendMock } = vi.hoisted(() => ({
  bookingDb: { findUnique: vi.fn() },
  sendMock: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { booking: bookingDb } }));
vi.mock("@/lib/telegram/bot", () => ({ sendTelegramMessage: sendMock }));

const { formatBookingConfirmation, notifyBookingConfirmed } = await import("./booking-notice");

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
        "⏰ Time: 9:00 AM",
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
    expect(text).toContain("⏰ Time: 6:00 PM");
    expect(text).toContain("⏱ Duration: 1.5 hour(s)");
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
