import { beforeEach, describe, expect, it, vi } from "vitest";

// I2: getLiveCourtsSnapshot is the shared function behind both the admin
// Live Courts board and the Mini App's /api/customer/availability — neither
// call site used to sweep stale booking holds at all (only
// POST /api/customer/bookings did), so a lapsed hold's BookingSlot rows kept
// blocking the hour until some unrelated customer happened to POST a
// booking. Both I/O boundaries (Prisma, expireStaleBookingHolds) are mocked;
// the goal here is pinning the sweep call and its non-blocking failure
// handling, not re-testing the snapshot's own projection logic.
const { courtDb, courtSlotDb, bookingSlotDb, courtSlotBlockDb, expireStaleBookingHoldsMock } = vi.hoisted(() => ({
  courtDb: { findMany: vi.fn() },
  courtSlotDb: { findMany: vi.fn() },
  bookingSlotDb: { findMany: vi.fn() },
  courtSlotBlockDb: { findMany: vi.fn() },
  expireStaleBookingHoldsMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    court: courtDb,
    courtSlot: courtSlotDb,
    bookingSlot: bookingSlotDb,
    courtSlotBlock: courtSlotBlockDb,
  },
}));

vi.mock("@/lib/core/payments", () => ({
  expireStaleBookingHolds: expireStaleBookingHoldsMock,
}));

const { getLiveCourtsSnapshot } = await import("./live-courts");

function resetMocks() {
  vi.clearAllMocks();
  courtDb.findMany.mockResolvedValue([]);
  courtSlotDb.findMany.mockResolvedValue([]);
  bookingSlotDb.findMany.mockResolvedValue([]);
  courtSlotBlockDb.findMany.mockResolvedValue([]);
  expireStaleBookingHoldsMock.mockResolvedValue(undefined);
}

describe("getLiveCourtsSnapshot — opportunistic sweep (I2)", () => {
  beforeEach(resetMocks);

  it("sweeps stale booking holds on every read, before querying the board's own data", async () => {
    const callOrder: string[] = [];
    expireStaleBookingHoldsMock.mockImplementation(async () => {
      callOrder.push("sweep");
    });
    courtDb.findMany.mockImplementation(async () => {
      callOrder.push("courts");
      return [];
    });

    await getLiveCourtsSnapshot(new Date("2026-09-15T00:00:00.000Z"));

    expect(expireStaleBookingHoldsMock).toHaveBeenCalledTimes(1);
    expect(callOrder[0]).toBe("sweep");
  });

  it("never blocks or fails the read when the sweep itself rejects", async () => {
    expireStaleBookingHoldsMock.mockRejectedValue(new Error("db blip"));

    await expect(
      getLiveCourtsSnapshot(new Date("2026-09-15T00:00:00.000Z")),
    ).resolves.toMatchObject({ courts: [] });
  });
});

describe("getLiveCourtsSnapshot — revenueToday", () => {
  beforeEach(resetMocks);

  const slot = (bookingId: number, hour: string, amount: string, booking: Record<string, unknown>) => ({
    courtId: BigInt(1),
    slotDate: new Date("2026-09-15T00:00:00.000Z"),
    hour: new Date(`1970-01-01T${hour}:00.000Z`),
    amount,
    booking: { id: BigInt(bookingId), no: `B${bookingId}`, customer: { name: "C" }, ...booking },
  });

  it("counts what the customer paid after discount, not the slots' list price", async () => {
    bookingSlotDb.findMany.mockResolvedValue([
      // $20 + $20 booking with a $10 coupon → $30 revenue
      slot(1, "08:00", "20.00", { status: "paid", subTotal: "40.00", total: "30.00" }),
      slot(1, "08:30", "20.00", { status: "paid", subTotal: "40.00", total: "30.00" }),
      // undiscounted completed booking → full $15
      slot(2, "09:00", "15.00", { status: "completed", subTotal: "15.00", total: "15.00" }),
      // unpaid / cancelled bookings never count
      slot(3, "10:00", "20.00", { status: "pending", subTotal: "20.00", total: "20.00" }),
      slot(4, "11:00", "20.00", { status: "cancelled", subTotal: "20.00", total: "20.00" }),
    ]);

    const snapshot = await getLiveCourtsSnapshot(new Date("2026-09-15T00:00:00.000Z"));

    expect(snapshot.summary.revenueToday).toBe(45);
  });

  // 2026-11-28: add-ons sit in subTotal and total but not in any slot, so
  // sharing total by subTotal showed the court's part only ($15 of $36).
  it("counts the add-ons too — everything the customer paid", async () => {
    // Court $20 + add-ons $28 = $48, 25% off → $36.
    const booking = { status: "paid", bookingAmount: "20.00", subTotal: "48.00", total: "36.00" };
    bookingSlotDb.findMany.mockResolvedValue([
      slot(1, "11:00", "5.00", booking),
      slot(1, "11:30", "5.00", booking),
      slot(1, "12:00", "5.00", booking),
      slot(1, "12:30", "5.00", booking),
    ]);

    const snapshot = await getLiveCourtsSnapshot(new Date("2026-09-15T00:00:00.000Z"));

    expect(snapshot.summary.revenueToday).toBe(36);
  });

  it("counts add-ons that a promo doesn't apply to in full", async () => {
    // Court $40, Coach $20, Water $2 (no promo), 10% off → $56.
    const booking = { status: "paid", bookingAmount: "40.00", subTotal: "62.00", total: "56.00" };
    bookingSlotDb.findMany.mockResolvedValue([slot(1, "08:00", "20.00", booking), slot(1, "08:30", "20.00", booking)]);

    const snapshot = await getLiveCourtsSnapshot(new Date("2026-09-15T00:00:00.000Z"));

    expect(snapshot.summary.revenueToday).toBe(56);
  });

  it("still counts a booking saved before the court amount existed", async () => {
    bookingSlotDb.findMany.mockResolvedValue([
      slot(1, "08:00", "12.00", { status: "paid", bookingAmount: "0.00", subTotal: "12.00", total: "12.00" }),
    ]);

    const snapshot = await getLiveCourtsSnapshot(new Date("2026-09-15T00:00:00.000Z"));

    expect(snapshot.summary.revenueToday).toBe(12);
  });

  it("counts a fully discounted booking as zero revenue", async () => {
    bookingSlotDb.findMany.mockResolvedValue([
      slot(1, "08:00", "20.00", { status: "paid", subTotal: "20.00", total: "0.00" }),
    ]);

    const snapshot = await getLiveCourtsSnapshot(new Date("2026-09-15T00:00:00.000Z"));

    expect(snapshot.summary.revenueToday).toBe(0);
  });
});
