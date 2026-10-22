import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    booking: { findUnique: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    bookingModification: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    bookingSlot: { findFirst: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
    bookingPaymentAllocation: { create: vi.fn() },
    couponRedemption: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
    court: { findUnique: vi.fn() },
    courtSlotBlock: { findFirst: vi.fn() },
    payment: { update: vi.fn() },
    paymentMethod: { findUniqueOrThrow: vi.fn() },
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
    no: "GSC-0042",
    branchId: BigInt(2),
    trainerId: null,
    couponId: null,
    paymentMethodId: BigInt(901),
    rateTier: "weekday",
    billedPeople: 1,
    source: "mini_app",
    internalNote: null,
    createdAt: new Date("2026-09-20T05:00:00.000Z"),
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
  mocks.tx.booking.create.mockResolvedValue({ id: BigInt(202) });
  mocks.tx.bookingPaymentAllocation.create.mockResolvedValue({});
  mocks.tx.couponRedemption.findFirst.mockResolvedValue(null);
  mocks.tx.payment.update.mockResolvedValue({});
  mocks.tx.paymentMethod.findUniqueOrThrow.mockImplementation(({ where }: { where: { code: string } }) =>
    Promise.resolve({
      id: ({ carried: BigInt(903), credits: BigInt(900), khqr: BigInt(901) } as Record<string, bigint>)[where.code],
    }),
  );
  mocks.tx.court.findUnique.mockResolvedValue({ id: BigInt(5), branchId: BigInt(2), status: "active" });
  mocks.tx.courtSlotBlock.findFirst.mockResolvedValue(null);
}

/* Applying a change (2026-10-16): one transaction cancels the booking, creates
 * its replacement with the same number, and settles the difference. */
describe("applyModificationTx", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetTx();
  });

  const apply = (mod = modification()) =>
    applyModificationTx(mocks.tx as never, mod as never, { now });

  it("cancels the old booking and creates its replacement with the same number", async () => {
    await expect(apply()).resolves.toEqual({ ok: true, newBookingId: BigInt(202) });

    expect(mocks.tx.booking.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(101), status: "paid", modificationCount: 0 },
      data: { status: "cancelled", cancelReason: "Modified by customer" },
    });
    expect(mocks.tx.bookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: BigInt(101) } });
    expect(mocks.tx.booking.create).toHaveBeenCalledWith({
      data: {
        no: "GSC-0042",
        branchId: BigInt(2),
        customerId: BigInt(7),
        courtId: BigInt(5),
        trainerId: null,
        couponId: null,
        paymentMethodId: BigInt(901),
        pricingMode: "full_court",
        rateTier: "weekday",
        peopleCount: 1,
        billedPeople: 1,
        source: "mini_app",
        internalNote: null,
        subTotal: 16,
        discountTotal: 0,
        total: 16,
        status: "paid",
        modifiedFromId: BigInt(101),
        modificationCount: 1,
        createdAt: new Date("2026-09-20T05:00:00.000Z"),
      },
    });
    expect(mocks.tx.bookingSlot.createMany).toHaveBeenCalledWith({
      data: [
        { bookingId: BigInt(202), courtSlotId: BigInt(31), courtId: BigInt(5), slotDate, hour: new Date("1970-01-01T18:00:00.000Z"), rate: 8, amount: 8 },
        { bookingId: BigInt(202), courtSlotId: BigInt(31), courtId: BigInt(5), slotDate, hour: new Date("1970-01-01T18:30:00.000Z"), rate: 8, amount: 8 },
      ],
    });
    expect(mocks.tx.bookingModification.update).toHaveBeenCalledWith({
      where: { id: BigInt(900) },
      data: {
        status: "refunded",
        appliedAt: now,
        newBookingId: BigInt(202),
        // The session moved from, kept before its slots are released.
        fromSlotDate: new Date("2026-09-27T00:00:00.000Z"),
        fromHours: ["18:00", "18:30"],
      },
    });
  });

  it("carries the new total over and refunds the rest of a cheaper change to credit", async () => {
    await apply();

    expect(mocks.tx.bookingPaymentAllocation.create).toHaveBeenCalledTimes(1);
    expect(mocks.tx.bookingPaymentAllocation.create).toHaveBeenCalledWith({
      data: { bookingId: BigInt(202), paymentMethodId: BigInt(903), couponId: null, amount: 16, status: "confirmed", isActive: true },
    });
    expect(mocks.refundMock).toHaveBeenCalledWith(mocks.tx, BigInt(7), 8, {
      action: "Booking modification refund",
      bookingId: BigInt(202),
    });
    expect(mocks.debitMock).not.toHaveBeenCalled();
  });

  // The user's example: $20 - $5 = $15 paid; $25 - $5 = $20 -> $5 more.
  it("carries the old total and debits the extra when paid with Credit", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ subTotal: 20, discountTotal: 5, total: 15 }));

    await apply(modification({ oldTotal: 15, newSubTotal: 25, newDiscountTotal: 5, newTotal: 20, difference: 5, creditApplied: 5, bankDue: 0 }));

    const amounts = mocks.tx.bookingPaymentAllocation.create.mock.calls.map(
      ([a]: { data: { paymentMethodId: bigint; amount: number } }[]) => [a.data.paymentMethodId, a.data.amount],
    );
    expect(amounts).toEqual([[BigInt(903), 15], [BigInt(900), 5]]);
    expect(mocks.debitMock).toHaveBeenCalledWith(mocks.tx, BigInt(7), 5, {
      action: "Booking modification",
      bookingId: BigInt(202),
    });
    expect(mocks.tx.payment.update).not.toHaveBeenCalled();
  });

  it("carries the old total and moves the KHQR payment to the replacement", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ subTotal: 20, discountTotal: 5, total: 15 }));

    await apply(
      modification({ oldTotal: 15, newSubTotal: 25, newDiscountTotal: 5, newTotal: 20, difference: 5, creditApplied: 0, bankDue: 5, paymentId: BigInt(77) }),
    );

    const amounts = mocks.tx.bookingPaymentAllocation.create.mock.calls.map(
      ([a]: { data: { paymentMethodId: bigint; amount: number } }[]) => [a.data.paymentMethodId, a.data.amount],
    );
    expect(amounts).toEqual([[BigInt(903), 15], [BigInt(901), 5]]);
    expect(mocks.tx.payment.update).toHaveBeenCalledWith({
      where: { id: BigInt(77) },
      data: { bookingId: BigInt(202) },
    });
    expect(mocks.debitMock).not.toHaveBeenCalled();
  });

  // The replacement's method is how this change was paid (2026-10-22): a
  // booking paid by Credit and changed with KHQR now reads KHQR.
  it("records KHQR on the replacement when the extra was paid by KHQR", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ paymentMethodId: BigInt(900), total: 15 }));

    await apply(modification({ oldTotal: 15, newTotal: 20, difference: 5, creditApplied: 0, bankDue: 5, paymentId: BigInt(77) }));

    expect(mocks.tx.booking.create.mock.calls[0][0].data.paymentMethodId).toBe(BigInt(901));
  });

  it("records Credit on the replacement when the extra was paid by Credit", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ paymentMethodId: BigInt(901), total: 15 }));

    await apply(modification({ oldTotal: 15, newTotal: 20, difference: 5, creditApplied: 5, bankDue: 0 }));

    expect(mocks.tx.booking.create.mock.calls[0][0].data.paymentMethodId).toBe(BigInt(900));
  });

  it("keeps the old booking's method when nothing extra was paid", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ paymentMethodId: BigInt(900) }));

    await apply();

    expect(mocks.tx.booking.create.mock.calls[0][0].data.paymentMethodId).toBe(BigInt(900));
  });

  // A fully-discounted booking has nothing to carry.
  it("writes no zero-amount carried allocation when the old total was $0", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ subTotal: 24, discountTotal: 24, total: 0 }));

    await apply(modification({ oldTotal: 0, newSubTotal: 16, newDiscountTotal: 16, newTotal: 0, difference: 0 }));

    expect(mocks.tx.bookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("moves the coupon redemption to the replacement", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ couponId: BigInt(4), subTotal: 24, discountTotal: 10, total: 14 }));
    mocks.tx.couponRedemption.findFirst.mockResolvedValue({ id: BigInt(55), couponId: BigInt(4), customerId: BigInt(7) });

    await apply(modification({ newDiscountTotal: 8, newTotal: 8, difference: -6, oldTotal: 14 }));

    expect(mocks.tx.couponRedemption.update).toHaveBeenCalledWith({
      where: { id: BigInt(55) },
      data: { isActive: false },
    });
    expect(mocks.tx.couponRedemption.create).toHaveBeenCalledWith({
      data: { couponId: BigInt(4), bookingId: BigInt(202), customerId: BigInt(7), discountAmount: 8, isActive: true },
    });
  });

  // The replacement carries the count, so the cap spans the chain.
  it("makes a second change from the replacement with count 2", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ id: BigInt(202), modificationCount: 1 }));

    await apply(modification({ bookingId: BigInt(202) }));

    expect(mocks.tx.booking.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ no: "GSC-0042", modifiedFromId: BigInt(202), modificationCount: 2 }),
    });
  });

  it("refuses a booking that is already cancelled (e.g. replaced)", async () => {
    mocks.tx.booking.findUnique.mockResolvedValue(booking({ status: "cancelled" }));

    expect((await apply()).ok).toBe(false);
    expect(mocks.tx.booking.create).not.toHaveBeenCalled();
  });

  it("refuses without writing when the new time was taken", async () => {
    mocks.tx.bookingSlot.findFirst.mockResolvedValue({ id: BigInt(1) });

    await expect(apply()).resolves.toEqual({ ok: false, reason: "That time isn't available any more." });
    expect(mocks.tx.booking.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.booking.create).not.toHaveBeenCalled();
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
        status: { in: ["paid", "refunded", "modified"] },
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
    expect(mocks.tx.booking.create).not.toHaveBeenCalled();
    expect(mocks.tx.bookingSlot.deleteMany).not.toHaveBeenCalled();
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

    expect(r).toMatchObject({ status: "applied", newBookingId: BigInt(202), difference: -8, refunded: 8, creditApplied: 0 });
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

  it("applies at once with Credit when the balance covers the whole extra", async () => {
    mocks.priceMock.mockResolvedValue({ ...priced, subTotal: 30 });
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 10 });

    const r = await requestModification(BigInt(101), BigInt(7), { ...INPUT, payWith: "credits" }, now);

    expect(r).toMatchObject({ status: "applied", difference: 6, creditApplied: 6, refunded: 0 });
    expect(mocks.debitMock).toHaveBeenCalledWith(mocks.tx, BigInt(7), 6, expect.anything());
    expect(mocks.paymentMock).not.toHaveBeenCalled();
  });

  it("refuses Credit on a short balance, writing nothing (no split)", async () => {
    mocks.priceMock.mockResolvedValue({ ...priced, subTotal: 36 });
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 5 });

    await expect(
      requestModification(BigInt(101), BigInt(7), { ...INPUT, payWith: "credits" }, now),
    ).rejects.toMatchObject({ status: 422, message: "Not enough credits balance" });
    expect(mocks.transactionMock).not.toHaveBeenCalled();
    expect(mocks.paymentMock).not.toHaveBeenCalled();
  });

  it("bills the whole extra by KHQR and never touches credit, even with a balance", async () => {
    mocks.priceMock.mockResolvedValue({ ...priced, subTotal: 36 });
    mocks.customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 50 });
    const expiresAt = new Date("2026-09-26T02:10:00.000Z");
    mocks.paymentMock.mockImplementation(async (args: { record: (id: bigint) => Promise<unknown> }) => {
      await args.record(BigInt(555));
      return { tranId: "GSC-X", amount: 12, expiresAt, qrString: "qr" };
    });

    const r = await requestModification(
      BigInt(101),
      BigInt(7),
      { ...INPUT, payWith: "khqr", paymentOption: "abapay_khqr" },
      now,
    );

    expect(r).toMatchObject({ status: "pending", payment: { tranId: "GSC-X", amount: 12, expiresAt } });
    expect(mocks.paymentMock).toHaveBeenCalledWith(expect.objectContaining({ amount: 12 }));
    expect(mocks.modificationDb.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ paymentId: BigInt(555), creditApplied: 0, bankDue: 12, status: "pending" }),
    });
    expect(mocks.tx.booking.updateMany).not.toHaveBeenCalled();
    expect(mocks.debitMock).not.toHaveBeenCalled();
  });

  it("asks how to pay when the change costs more and no pick was sent", async () => {
    mocks.priceMock.mockResolvedValue({ ...priced, subTotal: 36 });

    await expect(requestModification(BigInt(101), BigInt(7), INPUT, now)).rejects.toMatchObject({
      status: 422,
      message: "Choose how to pay.",
    });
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

    await expect(requestModification(BigInt(101), BigInt(7), { ...INPUT, payWith: "credits" }, now)).rejects.toMatchObject({
      status: 409,
      message: "Your credit balance changed. Please try again.",
    });
  });
});
