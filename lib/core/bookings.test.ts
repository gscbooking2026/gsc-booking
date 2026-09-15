import { beforeEach, describe, expect, it, vi } from "vitest";

// Mocked-boundary style, matching lib/core/payments.test.ts and
// lib/core/customers.test.ts: createWalkInBooking's two I/O boundaries here
// are Prisma (top-level reads outside the transaction, plus the tx client
// inside it) and lib/core/customers' credit helpers. Both are mockable
// without a database. Pricing math (rateForTier, priceBooking) stays real —
// only the I/O it's wired to is replaced — so the actual amounts computed
// are exercised, not assumed.
const {
  courtDb,
  courtSlotDb,
  courtSlotBlockDb,
  bookingFindFirstMock,
  transactionMock,
  txBooking,
  txCustomer,
  txCouponRedemption,
  debitMock,
} = vi.hoisted(() => {
  const courtDb = { findUnique: vi.fn() };
  const courtSlotDb = { findFirst: vi.fn() };
  const courtSlotBlockDb = { findFirst: vi.fn() };
  const bookingFindFirstMock = vi.fn();
  const txBooking = { create: vi.fn() };
  const txCustomer = { findUniqueOrThrow: vi.fn() };
  const txCouponRedemption = { create: vi.fn() };
  const transactionMock = vi.fn(async (cb: (tx: unknown) => unknown) =>
    cb({ customer: txCustomer, booking: txBooking, couponRedemption: txCouponRedemption }),
  );
  const debitMock = vi.fn();
  return {
    courtDb,
    courtSlotDb,
    courtSlotBlockDb,
    bookingFindFirstMock,
    transactionMock,
    txBooking,
    txCustomer,
    txCouponRedemption,
    debitMock,
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    court: courtDb,
    courtSlot: courtSlotDb,
    courtSlotBlock: courtSlotBlockDb,
    booking: { findFirst: bookingFindFirstMock },
    $transaction: transactionMock,
  },
}));

vi.mock("@/lib/core/customers", () => ({
  debitCustomerCreditTx: debitMock,
  refundCustomerCreditTx: vi.fn(),
}));

const { createCustomerBooking, BOOKING_HOLD_MINUTES } = await import("./bookings");

function resetMocks() {
  vi.clearAllMocks();
  transactionMock.mockImplementation(async (cb: (tx: unknown) => unknown) =>
    cb({ customer: txCustomer, booking: txBooking, couponRedemption: txCouponRedemption }),
  );
  courtDb.findUnique.mockResolvedValue({
    id: BigInt(1),
    courtTypeId: BigInt(5),
    branchId: BigInt(2),
    status: "active",
  });
  // Rate set on every tier/mode so the booking prices regardless of which
  // weekday the test's date happens to fall on.
  courtSlotDb.findFirst.mockResolvedValue({
    id: BigInt(50),
    weekdayFullCourtRate: 20,
    weekdayPerPersonRate: 5,
    weekendFullCourtRate: 20,
    weekendPerPersonRate: 5,
    holidayFullCourtRate: 20,
    holidayPerPersonRate: 5,
  });
  courtSlotBlockDb.findFirst.mockResolvedValue(null);
  bookingFindFirstMock.mockResolvedValue(null);
  txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7) });
  txBooking.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve({
      id: BigInt(101),
      no: "GSC-0001",
      ...data,
      bookingSlots: [],
      customer: { id: BigInt(7) },
      court: { branch: {} },
    }),
  );
}

const INPUT = {
  courtId: "1",
  date: "2026-09-16",
  hours: ["18:00"],
  pricingMode: "full_court" as const,
  peopleCount: 1,
};

describe("createCustomerBooking — credits path (default, must not change)", () => {
  beforeEach(resetMocks);

  it("writes status confirmed with no hold, and debits credit inside the transaction", async () => {
    await createCustomerBooking(INPUT, BigInt(7));

    expect(txBooking.create).toHaveBeenCalledTimes(1);
    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("confirmed");
    expect(data.holdExpiresAt).toBeNull();

    expect(debitMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      expect.any(Number),
      expect.objectContaining({ action: "Booking payment" }),
    );
  });

  it("keeps this behaviour when explicitly passed no options at all", async () => {
    // Exercises the exact call shape every existing caller uses today
    // (app/api/customer/bookings/route.ts before this change) — no third
    // argument at all.
    await createCustomerBooking(INPUT, BigInt(7));

    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("confirmed");
  });
});

describe("createCustomerBooking — ABA pending+hold path", () => {
  beforeEach(resetMocks);

  it("writes status pending with holdExpiresAt ~BOOKING_HOLD_MINUTES ahead, and does not debit credit", async () => {
    const before = Date.now();
    await createCustomerBooking(INPUT, BigInt(7), { paymentMethod: "aba" });
    const after = Date.now();

    expect(txBooking.create).toHaveBeenCalledTimes(1);
    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("pending");

    const holdExpiresAt = data.holdExpiresAt as Date;
    expect(holdExpiresAt).toBeInstanceOf(Date);
    const expectedMs = BOOKING_HOLD_MINUTES * 60_000;
    expect(holdExpiresAt.getTime()).toBeGreaterThanOrEqual(before + expectedMs - 1000);
    expect(holdExpiresAt.getTime()).toBeLessThanOrEqual(after + expectedMs + 1000);

    expect(debitMock).not.toHaveBeenCalled();
  });

  it("still claims the slot through the same booking_slots_slot unique index — a 409 on a taken slot is unchanged", async () => {
    // Same mechanism as the credits path: a unique constraint violation
    // inside the transaction surfaces as BookingError 409. Nothing about the
    // hold path is supposed to touch that.
    const conflict = Object.assign(new Error("unique"), {
      code: "P2002",
      meta: { target: ["booking_slots_slot"] },
    });
    txBooking.create.mockRejectedValue(conflict);

    await expect(
      createCustomerBooking(INPUT, BigInt(7), { paymentMethod: "aba" }),
    ).rejects.toMatchObject({ status: 409 });
  });
});
