import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    booking: { findUnique: vi.fn(), updateMany: vi.fn() },
    bookingModification: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    bookingSlot: { findFirst: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
    couponRedemption: { updateMany: vi.fn() },
    court: { findUnique: vi.fn() },
    courtSlotBlock: { findFirst: vi.fn() },
  };
  return {
    tx,
    bookingDb: { findFirst: vi.fn() },
    modificationDb: { findFirst: vi.fn(), create: vi.fn() },
    courtDb: { findUnique: vi.fn() },
    customerDb: { findUniqueOrThrow: vi.fn() },
    bookingSlotDb: { findFirst: vi.fn() },
    transactionMock: vi.fn(),
    priceMock: vi.fn(),
    debitMock: vi.fn(),
    refundMock: vi.fn(),
    paymentMock: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    booking: mocks.bookingDb,
    bookingModification: mocks.modificationDb,
    court: mocks.courtDb,
    customer: mocks.customerDb,
    bookingSlot: mocks.bookingSlotDb,
    $transaction: mocks.transactionMock,
  },
}));
vi.mock("@/lib/core/bookings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/bookings")>();
  return { ...actual, priceBooking: mocks.priceMock };
});
vi.mock("@/lib/core/customers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/customers")>();
  return { ...actual, debitCustomerCreditTx: mocks.debitMock, refundCustomerCreditTx: mocks.refundMock };
});
vi.mock("@/lib/core/payments", () => ({ createModificationPayment: mocks.paymentMock }));

const { applyModificationTx, requestModification } = await import("./booking-modifications");
const { InsufficientCreditError } = await import("@/lib/core/customers");

// 2026-09-26 09:00 venue.
const now = new Date("2026-09-26T02:00:00.000Z");
const court = { id: BigInt(5), branchId: BigInt(2), courtTypeId: BigInt(8), status: "active" };
const slotDate = new Date("2026-09-28T00:00:00.000Z");

function booking(over: Record<string, unknown> = {}) {
  return {
    id: BigInt(101),
    customerId: BigInt(7),
    status: "confirmed",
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

function modification(over: Record<string, unknown> = {}) {
  return {
    id: BigInt(900),
    bookingId: BigInt(101),
    customerId: BigInt(7),
    courtId: BigInt(5),
    slotDate,
    hours: {
      rateTier: "weekday",
      slots: [
        { hour: "18:00", courtSlotId: "31", rate: 8, amount: 8 },
        { hour: "18:30", courtSlotId: "31", rate: 8, amount: 8 },
      ],
    },
    oldTotal: 24,
    newSubTotal: 16,
    newDiscountTotal: 0,
    newTotal: 16,
    difference: -8,
    creditApplied: 0,
    bankDue: 0,
    paymentId: null,
    status: "pending",
    createdAt: new Date("2026-09-26T01:59:00.000Z"),
    ...over,
  };
}

function resetTx() {
  mocks.tx.booking.findUnique.mockResolvedValue(booking());
  mocks.tx.booking.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.bookingModification.findFirst.mockResolvedValue(null);
  mocks.tx.bookingModification.update.mockResolvedValue({});
  mocks.tx.bookingSlot.findFirst.mockResolvedValue(null);
  mocks.tx.bookingSlot.deleteMany.mockResolvedValue({ count: 2 });
  mocks.tx.bookingSlot.createMany.mockResolvedValue({ count: 2 });
  mocks.tx.couponRedemption.updateMany.mockResolvedValue({ count: 0 });
  mocks.tx.court.findUnique.mockResolvedValue({ id: BigInt(5), branchId: BigInt(2), status: "active" });
  mocks.tx.courtSlotBlock.findFirst.mockResolvedValue(null);
}

/* Applying a change (2026-09-26): one transaction swaps the slots, updates
 * the prices, counts the change, and settles the difference in credit. */
describe("applyModificationTx", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetTx();
  });

  const apply = (mod = modification(), opts = { debitCredit: true }) =>
    applyModificationTx(mocks.tx as never, mod as never, { ...opts, now });

  it("swaps the slots, updates the booking and counts the change", async () => {
    await expect(apply()).resolves.toEqual({ ok: true });

    expect(mocks.tx.booking.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(101), status: "confirmed", modificationCount: 0 },
      data: {
        courtId: BigInt(5),
        branchId: BigInt(2),
        subTotal: 16,
        discountTotal: 0,
        total: 16,
        rateTier: "weekday",
        modificationCount: { increment: 1 },
      },
    });
    expect(mocks.tx.bookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: BigInt(101) } });
    expect(mocks.tx.bookingSlot.createMany).toHaveBeenCalledWith({
      data: [
        { bookingId: BigInt(101), courtSlotId: BigInt(31), courtId: BigInt(5), slotDate, hour: new Date("1970-01-01T18:00:00.000Z"), rate: 8, amount: 8 },
        { bookingId: BigInt(101), courtSlotId: BigInt(31), courtId: BigInt(5), slotDate, hour: new Date("1970-01-01T18:30:00.000Z"), rate: 8, amount: 8 },
      ],
    });
    expect(mocks.tx.bookingModification.update).toHaveBeenCalledWith({
      where: { id: BigInt(900) },
      data: { status: "applied", appliedAt: now },
    });
  });

  it("refunds a cheaper change to credit", async () => {
    await apply();

    expect(mocks.refundMock).toHaveBeenCalledWith(mocks.tx, BigInt(7), 8, {
      action: "Booking modification refund",
      bookingId: BigInt(101),
    });
    expect(mocks.debitMock).not.toHaveBeenCalled();
  });

  it("debits the credit part of a pricier change", async () => {
    await apply(modification({ newSubTotal: 36, newTotal: 36, difference: 12, creditApplied: 5, bankDue: 7 }));

    expect(mocks.debitMock).toHaveBeenCalledWith(mocks.tx, BigInt(7), 5, {
      action: "Booking modification",
      bookingId: BigInt(101),
    });
    expect(mocks.refundMock).not.toHaveBeenCalled();
  });

  it("makes the coupon redemption follow the kept discount", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ subTotal: 24, discountTotal: 10, total: 14 }));

    await apply(modification({ newDiscountTotal: 8, newTotal: 0, difference: -14, oldTotal: 14 }));

    expect(mocks.tx.couponRedemption.updateMany).toHaveBeenCalledWith({
      where: { bookingId: BigInt(101), isActive: true },
      data: { discountAmount: 8 },
    });
  });

  it("refuses without writing when the new time was taken", async () => {
    mocks.tx.bookingSlot.findFirst.mockResolvedValue({ id: BigInt(1) });

    await expect(apply()).resolves.toEqual({ ok: false, reason: "That time isn't available any more." });
    expect(mocks.tx.booking.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.bookingSlot.deleteMany).not.toHaveBeenCalled();
    expect(mocks.debitMock).not.toHaveBeenCalled();
  });

  // Review fix: staff can block an hour or close the court while the
  // customer is on the ABA sheet — the paid change then becomes credit.
  it("refuses an hour blocked for maintenance since the quote", async () => {
    mocks.tx.courtSlotBlock.findFirst.mockResolvedValue({ id: BigInt(3) });

    expect((await apply()).ok).toBe(false);
    expect(mocks.tx.courtSlotBlock.findFirst).toHaveBeenCalledWith({
      where: {
        courtId: BigInt(5),
        slotDate,
        hour: { in: [new Date("1970-01-01T18:00:00.000Z"), new Date("1970-01-01T18:30:00.000Z")] },
      },
    });
    expect(mocks.tx.booking.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a court put under maintenance since the quote", async () => {
    mocks.tx.court.findUnique.mockResolvedValue({ id: BigInt(5), status: "maintenance" });

    expect((await apply()).ok).toBe(false);
    expect(mocks.tx.booking.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a booking cancelled in the meantime", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ status: "cancelled" }));

    const r = await apply();

    expect(r.ok).toBe(false);
    expect(mocks.tx.booking.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a booking already changed twice", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ modificationCount: 2 }));

    expect((await apply()).ok).toBe(false);
  });

  it("refuses a change overtaken by another one applied after it was asked", async () => {
    mocks.tx.bookingModification.findFirst.mockResolvedValue({ id: BigInt(901) });

    expect((await apply()).ok).toBe(false);
    expect(mocks.tx.bookingModification.findFirst).toHaveBeenCalledWith({
      where: {
        bookingId: BigInt(101),
        id: { not: BigInt(900) },
        status: "applied",
        appliedAt: { gt: modification().createdAt },
      },
    });
  });

  it("refuses when the booking's total no longer matches the quote", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ total: 30 }));

    expect((await apply()).ok).toBe(false);
  });

  it("refuses when another apply won the booking first", async () => {
    mocks.tx.booking.updateMany.mockResolvedValue({ count: 0 });

    expect((await apply()).ok).toBe(false);
    expect(mocks.tx.bookingSlot.deleteMany).not.toHaveBeenCalled();
    expect(mocks.debitMock).not.toHaveBeenCalled();
  });

  it("skips the debit when told to (the settlement credits instead)", async () => {
    await apply(modification({ difference: 12, creditApplied: 5 }), { debitCredit: false });

    expect(mocks.debitMock).not.toHaveBeenCalled();
  });
});

/* Requesting a change: ≤ 0 or credit covers → applied at once; otherwise a
 * pending change + an ABA checkout for the rest. */
describe("requestModification", () => {
  const INPUT = { courtId: "5", date: "2026-09-28", hours: ["18:00", "18:30"] };
  const priced = {
    rateTier: "weekday",
    pricingMode: "full_court",
    subTotal: 16,
    slots: [
      { courtSlotId: BigInt(31), courtId: BigInt(5), slotDate, hour: new Date("1970-01-01T18:00:00.000Z"), rate: 8, amount: 8 },
      { courtSlotId: BigInt(31), courtId: BigInt(5), slotDate, hour: new Date("1970-01-01T18:30:00.000Z"), rate: 8, amount: 8 },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    resetTx();
    mocks.bookingDb.findFirst.mockResolvedValue(booking());
    mocks.modificationDb.findFirst.mockResolvedValue(null);
    mocks.courtDb.findUnique.mockResolvedValue(court);
    mocks.bookingSlotDb.findFirst.mockResolvedValue(null);
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 0 });
    mocks.priceMock.mockResolvedValue(priced);
    mocks.transactionMock.mockImplementation((fn: (tx: unknown) => unknown) => fn(mocks.tx));
    mocks.tx.bookingModification.create.mockImplementation(({ data }: { data: object }) => ({
      id: BigInt(900),
      createdAt: now,
      ...data,
    }));
  });

  it("applies a cheaper change at once and reports the refund", async () => {
    const r = await requestModification(BigInt(101), BigInt(7), INPUT, now);

    expect(r).toMatchObject({ status: "applied", difference: -8, refunded: 8, creditApplied: 0 });
    expect(mocks.tx.bookingModification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        bookingId: BigInt(101),
        customerId: BigInt(7),
        courtId: BigInt(5),
        slotDate,
        hours: {
          rateTier: "weekday",
          slots: [
            { hour: "18:00", courtSlotId: "31", rate: 8, amount: 8 },
            { hour: "18:30", courtSlotId: "31", rate: 8, amount: 8 },
          ],
        },
        oldTotal: 24,
        newTotal: 16,
        difference: -8,
        status: "pending",
      }),
    });
    expect(mocks.refundMock).toHaveBeenCalled();
    expect(mocks.paymentMock).not.toHaveBeenCalled();
  });

  it("applies at once when credit covers the extra", async () => {
    mocks.priceMock.mockResolvedValue({ ...priced, subTotal: 30 });
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 10 });

    const r = await requestModification(BigInt(101), BigInt(7), INPUT, now);

    expect(r).toMatchObject({ status: "applied", difference: 6, creditApplied: 6, refunded: 0 });
    expect(mocks.debitMock).toHaveBeenCalledWith(mocks.tx, BigInt(7), 6, expect.anything());
    expect(mocks.paymentMock).not.toHaveBeenCalled();
  });

  it("opens an ABA checkout for what credit doesn't cover, changing nothing yet", async () => {
    mocks.priceMock.mockResolvedValue({ ...priced, subTotal: 36 });
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 5 });
    const expiresAt = new Date("2026-09-26T02:10:00.000Z");
    mocks.paymentMock.mockImplementation(async (args: { record: (id: bigint) => Promise<unknown> }) => {
      await args.record(BigInt(555));
      return { tranId: "GSC-X", amount: 7, expiresAt, qrString: "qr" };
    });

    const r = await requestModification(BigInt(101), BigInt(7), { ...INPUT, paymentOption: "abapay_khqr" }, now);

    expect(r).toMatchObject({ status: "pending", payment: { tranId: "GSC-X", amount: 7, expiresAt } });
    expect(mocks.paymentMock).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: BigInt(101), customerId: BigInt(7), amount: 7, paymentOption: "abapay_khqr" }),
    );
    expect(mocks.modificationDb.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ paymentId: BigInt(555), creditApplied: 5, bankDue: 7, status: "pending" }),
    });
    expect(mocks.tx.booking.updateMany).not.toHaveBeenCalled();
    expect(mocks.debitMock).not.toHaveBeenCalled();
  });

  it("409s when the time is taken between the check and the write", async () => {
    mocks.tx.bookingSlot.createMany.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));

    await expect(requestModification(BigInt(101), BigInt(7), INPUT, now)).rejects.toMatchObject({
      status: 409,
      message: "That time was just taken. Pick another.",
    });
  });

  it("409s with the reason when the apply refuses", async () => {
    mocks.tx.booking.updateMany.mockResolvedValue({ count: 0 });

    await expect(requestModification(BigInt(101), BigInt(7), INPUT, now)).rejects.toMatchObject({ status: 409 });
  });

  it("409s when the credit was spent in the meantime", async () => {
    mocks.priceMock.mockResolvedValue({ ...priced, subTotal: 30 });
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 10 });
    mocks.debitMock.mockRejectedValue(new InsufficientCreditError());

    await expect(requestModification(BigInt(101), BigInt(7), INPUT, now)).rejects.toMatchObject({
      status: 409,
      message: "Your credit balance changed. Please try again.",
    });
  });
});
