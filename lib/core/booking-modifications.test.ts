import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const bookingDb = { findFirst: vi.fn() };
  const modificationDb = { findFirst: vi.fn(), create: vi.fn() };
  const courtDb = { findUnique: vi.fn() };
  const customerDb = { findUniqueOrThrow: vi.fn() };
  const bookingSlotDb = { findFirst: vi.fn() };
  return { bookingDb, modificationDb, courtDb, customerDb, bookingSlotDb, priceMock: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    booking: mocks.bookingDb,
    bookingModification: mocks.modificationDb,
    court: mocks.courtDb,
    customer: mocks.customerDb,
    bookingSlot: mocks.bookingSlotDb,
  },
}));
vi.mock("@/lib/core/bookings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/bookings")>();
  return { ...actual, priceBooking: mocks.priceMock };
});

const { modificationEligibility, modifyBookingInputSchema, quoteModification, MAX_BOOKING_MODIFICATIONS } =
  await import("./booking-modifications");

/* Review fix (2026-09-26): only :00/:30 marks — "10:15" would slip past the
 * exact-match slot checks and the unique index and double-book a court. */
describe("modifyBookingInputSchema", () => {
  const base = { courtId: "5", date: "2026-09-28" };

  it("accepts on-the-hour and half-hour marks", () => {
    expect(modifyBookingInputSchema.safeParse({ ...base, hours: ["10:00", "10:30"] }).success).toBe(true);
  });

  it("refuses marks off the half-hour grid", () => {
    for (const mark of ["10:15", "10:45", "25:00", "10:99"]) {
      expect(modifyBookingInputSchema.safeParse({ ...base, hours: [mark] }).success, mark).toBe(false);
    }
  });
});

/* Customers can modify a Mini App booking (2026-09-26): confirmed, made in the
 * Mini App, at least 2 h before its ORIGINAL start, at most 2 times. */
describe("modificationEligibility", () => {
  const now = new Date("2026-09-26T02:00:00.000Z"); // 9:00 AM Phnom Penh
  function booking(over: Record<string, unknown> = {}) {
    return {
      status: "paid",
      createdBy: null,
      modificationCount: 0,
      // 2026-09-26 12:00 venue = 05:00 UTC → 3 h away
      bookingSlots: [{ slotDate: new Date("2026-09-26T00:00:00.000Z"), hour: new Date("1970-01-01T12:00:00.000Z") }],
      ...over,
    };
  }

  it("allows a paid Mini App booking 2 h+ away with changes left", () => {
    expect(modificationEligibility(booking(), now)).toEqual({ ok: true, modificationsLeft: 2 });
  });

  it("counts down the modifications left", () => {
    expect(modificationEligibility(booking({ modificationCount: 1 }), now)).toEqual({
      ok: true,
      modificationsLeft: 1,
    });
  });

  it("refuses after the second modification", () => {
    expect(modificationEligibility(booking({ modificationCount: MAX_BOOKING_MODIFICATIONS }), now)).toEqual({
      ok: false,
      reason: "This booking has already been changed twice.",
    });
  });

  it("refuses inside the last 2 hours before the start", () => {
    // 10:30 venue start → 1.5 h away
    const soon = booking({
      bookingSlots: [{ slotDate: new Date("2026-09-26T00:00:00.000Z"), hour: new Date("1970-01-01T10:30:00.000Z") }],
    });
    expect(modificationEligibility(soon, now)).toEqual({
      ok: false,
      reason: "Changes close 2 hours before the start. Call the front desk.",
    });
  });

  it("refuses a booking staff made (phone / counter)", () => {
    expect(modificationEligibility(booking({ createdBy: BigInt(3) }), now).ok).toBe(false);
  });

  it("refuses a booking that isn't paid", () => {
    for (const status of ["pending", "cancelled", "expired", "completed"]) {
      expect(modificationEligibility(booking({ status }), now).ok, status).toBe(false);
    }
  });

  it("uses the earliest slot as the start, whatever the order", () => {
    const unordered = booking({
      bookingSlots: [
        { slotDate: new Date("2026-09-26T00:00:00.000Z"), hour: new Date("1970-01-01T12:00:00.000Z") },
        { slotDate: new Date("2026-09-26T00:00:00.000Z"), hour: new Date("1970-01-01T10:30:00.000Z") },
      ],
    });
    expect(modificationEligibility(unordered, now).ok).toBe(false);
  });
});

describe("quoteModification", () => {
  // 2026-09-26 09:00 venue.
  const now = new Date("2026-09-26T02:00:00.000Z");
  const court = { id: BigInt(5), branchId: BigInt(2), courtTypeId: BigInt(8), status: "active" };

  function booking(over: Record<string, unknown> = {}) {
    return {
      id: BigInt(101),
      customerId: BigInt(7),
      status: "paid",
      createdBy: null,
      modificationCount: 0,
      courtId: BigInt(5),
      court,
      pricingMode: "full_court",
      peopleCount: 1,
      subTotal: 24,
      discountTotal: 0,
      total: 24,
      bookingSlots: [
        { slotDate: new Date("2026-09-27T00:00:00.000Z"), hour: new Date("1970-01-01T18:00:00.000Z") },
        { slotDate: new Date("2026-09-27T00:00:00.000Z"), hour: new Date("1970-01-01T18:30:00.000Z") },
      ],
      ...over,
    };
  }
  const INPUT = { courtId: "5", date: "2026-09-28", hours: ["18:00", "18:30"] };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bookingDb.findFirst.mockResolvedValue(booking());
    mocks.modificationDb.findFirst.mockResolvedValue(null);
    mocks.courtDb.findUnique.mockResolvedValue(court);
    mocks.bookingSlotDb.findFirst.mockResolvedValue(null);
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 0 });
    mocks.priceMock.mockResolvedValue({ subTotal: 24, slots: [], rateTier: "weekday", pricingMode: "full_court" });
  });

  it("refunds the difference when the new session is cheaper", async () => {
    mocks.priceMock.mockResolvedValue({ subTotal: 16, slots: [] });

    const q = await quoteModification(BigInt(101), BigInt(7), INPUT, now);

    expect(q).toMatchObject({ oldTotal: 24, newTotal: 16, difference: -8, modificationsLeft: 2 });
  });

  it("quotes the amount due and the balance, no split", async () => {
    mocks.priceMock.mockResolvedValue({ subTotal: 36, slots: [] });
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 5 });

    const q = await quoteModification(BigInt(101), BigInt(7), INPUT, now);

    expect(q).toMatchObject({ newTotal: 36, difference: 12, creditBalance: 5 });
    expect(q).not.toHaveProperty("creditApplied");
    expect(q).not.toHaveProperty("bankDue");
  });

  it("takes a fixed promo off the new price too", async () => {
    // $18 − $5 promo = $13 paid; a $12 slot is $12 − $5 = $7 → $6 back.
    mocks.bookingDb.findFirst.mockResolvedValue(booking({ subTotal: 18, discountTotal: 5, total: 13 }));
    mocks.priceMock.mockResolvedValue({ subTotal: 12, slots: [] });

    const q = await quoteModification(BigInt(101), BigInt(7), INPUT, now);

    expect(q).toMatchObject({ oldTotal: 13, newDiscountTotal: 5, newTotal: 7, difference: -6 });
  });

  it("keeps a fixed promo on a pricier slot", async () => {
    mocks.bookingDb.findFirst.mockResolvedValue(booking({ subTotal: 18, discountTotal: 5, total: 13 }));
    mocks.priceMock.mockResolvedValue({ subTotal: 24, slots: [] });

    const q = await quoteModification(BigInt(101), BigInt(7), INPUT, now);

    expect(q).toMatchObject({ newDiscountTotal: 5, newTotal: 19, difference: 6 });
  });

  it("re-works a percent promo on the new price", async () => {
    const coupon = { discountType: "percent", discountValue: 20 };
    mocks.bookingDb.findFirst.mockResolvedValue(booking({ subTotal: 20, discountTotal: 4, total: 16, coupon }));
    mocks.priceMock.mockResolvedValue({ subTotal: 12, slots: [] });

    const q = await quoteModification(BigInt(101), BigInt(7), INPUT, now);

    expect(q).toMatchObject({ newDiscountTotal: 2.4, newTotal: 9.6, difference: -6.4 });
  });

  it("caps the promo at the new price", async () => {
    mocks.bookingDb.findFirst.mockResolvedValue(booking({ subTotal: 24, discountTotal: 10, total: 14 }));
    mocks.priceMock.mockResolvedValue({ subTotal: 8, slots: [] });

    const q = await quoteModification(BigInt(101), BigInt(7), INPUT, now);

    expect(q).toMatchObject({ newDiscountTotal: 8, newTotal: 0, difference: -14 });
  });

  it("prices with the booking's own pricing mode and people count", async () => {
    mocks.bookingDb.findFirst.mockResolvedValue(booking({ pricingMode: "per_person", peopleCount: 4 }));

    await quoteModification(BigInt(101), BigInt(7), INPUT, now);

    expect(mocks.priceMock).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-09-28", hours: ["18:00", "18:30"], pricingMode: "per_person", peopleCount: 4 }),
      court,
    );
  });

  it("404s a booking that isn't the customer's", async () => {
    mocks.bookingDb.findFirst.mockResolvedValue(null);

    await expect(quoteModification(BigInt(101), BigInt(7), INPUT, now)).rejects.toMatchObject({ status: 404 });
    expect(mocks.bookingDb.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: BigInt(101), customerId: BigInt(7) } }),
    );
  });

  it("refuses an ineligible booking with the reason", async () => {
    mocks.bookingDb.findFirst.mockResolvedValue(booking({ modificationCount: 2 }));

    await expect(quoteModification(BigInt(101), BigInt(7), INPUT, now)).rejects.toMatchObject({
      status: 409,
      message: "This booking has already been changed twice.",
    });
  });

  it("refuses a court of another type", async () => {
    mocks.courtDb.findUnique.mockResolvedValue({ ...court, id: BigInt(9), courtTypeId: BigInt(99) });

    await expect(
      quoteModification(BigInt(101), BigInt(7), { ...INPUT, courtId: "9" }, now),
    ).rejects.toMatchObject({ status: 422, message: "Pick a court of the same type." });
  });

  it("refuses a court at another branch", async () => {
    mocks.courtDb.findUnique.mockResolvedValue({ ...court, id: BigInt(9), branchId: BigInt(3) });

    await expect(
      quoteModification(BigInt(101), BigInt(7), { ...INPUT, courtId: "9" }, now),
    ).rejects.toMatchObject({ status: 422, message: "A booking can't be moved to another branch." });
  });

  it("allows another court of the same type at the same branch", async () => {
    mocks.courtDb.findUnique.mockResolvedValue({ ...court, id: BigInt(9) });

    await expect(
      quoteModification(BigInt(101), BigInt(7), { ...INPUT, courtId: "9" }, now),
    ).resolves.toBeDefined();
  });

  it("refuses a time someone else has booked", async () => {
    mocks.bookingSlotDb.findFirst.mockResolvedValue({ id: BigInt(1) });

    await expect(quoteModification(BigInt(101), BigInt(7), INPUT, now)).rejects.toMatchObject({
      status: 409,
      message: "That time isn't available any more.",
    });
    expect(mocks.bookingSlotDb.findFirst).toHaveBeenCalledWith({
      where: {
        courtId: BigInt(5),
        slotDate: new Date("2026-09-28T00:00:00.000Z"),
        hour: { in: [new Date("1970-01-01T18:00:00.000Z"), new Date("1970-01-01T18:30:00.000Z")] },
        bookingId: { not: BigInt(101) },
      },
    });
  });

  it("refuses the same session it already is", async () => {
    await expect(
      quoteModification(BigInt(101), BigInt(7), { courtId: "5", date: "2026-09-27", hours: ["18:00", "18:30"] }, now),
    ).rejects.toMatchObject({ status: 422, message: "That's the same as your current booking." });
  });

  it("refuses hours that aren't one continuous session", async () => {
    await expect(
      quoteModification(BigInt(101), BigInt(7), { ...INPUT, hours: ["18:00", "19:00"] }, now),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("refuses a new time in the past", async () => {
    await expect(
      quoteModification(BigInt(101), BigInt(7), { ...INPUT, date: "2026-09-25" }, now),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("refuses while another change is still waiting for payment", async () => {
    mocks.modificationDb.findFirst.mockResolvedValue({ id: BigInt(1) });

    await expect(quoteModification(BigInt(101), BigInt(7), INPUT, now)).rejects.toMatchObject({ status: 409 });
    expect(mocks.modificationDb.findFirst).toHaveBeenCalledWith({
      where: {
        bookingId: BigInt(101),
        status: "pending",
        payment: { status: "pending", expiresAt: { gt: now } },
      },
    });
  });
});
