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
  bookingFindUniqueMock,
  customerDb,
  paymentMethodDb,
  transactionMock,
  txBooking,
  txCustomer,
  txCouponRedemption,
  txPayment,
  txBookingSlot,
  txCreditHistoryLog,
  txPaymentMethod,
  txBookingPaymentAllocation,
  debitMock,
  refundMock,
} = vi.hoisted(() => {
  const courtDb = { findUnique: vi.fn() };
  const courtSlotDb = { findFirst: vi.fn() };
  const courtSlotBlockDb = { findFirst: vi.fn() };
  const bookingFindFirstMock = vi.fn();
  // updateBooking reads the booking it is about to rebuild before opening its
  // transaction — the existing discount and status come from here.
  const bookingFindUniqueMock = vi.fn();
  // Top-level customer mock — distinct from `txCustomer` below, which only
  // answers reads made inside `$transaction`. `quoteCustomerBooking` reads
  // the customer's balance outside any transaction, so it needs this one.
  const customerDb = { findUniqueOrThrow: vi.fn() };
  // Top-level payment-method mock — distinct from `txPaymentMethod` below.
  // The walk-in counter method is resolved OUTSIDE the booking transaction
  // (it's configuration, not contended state), so it needs its own stand-in.
  const paymentMethodDb = { findUnique: vi.fn() };
  const txBooking = {
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
  };
  const txCustomer = { findUniqueOrThrow: vi.fn() };
  const txCouponRedemption = { create: vi.fn(), updateMany: vi.fn() };
  const txPayment = { findFirst: vi.fn(), findMany: vi.fn() };
  const txBookingSlot = { deleteMany: vi.fn() };
  const txCreditHistoryLog = { findFirst: vi.fn(), findMany: vi.fn() };
  const txPaymentMethod = { findUniqueOrThrow: vi.fn() };
  const txBookingPaymentAllocation = { create: vi.fn() };
  const transactionMock = vi.fn(async (cb: (tx: unknown) => unknown) =>
    cb({
      customer: txCustomer,
      booking: txBooking,
      couponRedemption: txCouponRedemption,
      payment: txPayment,
      bookingSlot: txBookingSlot,
      creditHistoryLog: txCreditHistoryLog,
      paymentMethod: txPaymentMethod,
      bookingPaymentAllocation: txBookingPaymentAllocation,
    }),
  );
  const debitMock = vi.fn();
  const refundMock = vi.fn();
  return {
    courtDb,
    courtSlotDb,
    courtSlotBlockDb,
    bookingFindFirstMock,
    bookingFindUniqueMock,
    customerDb,
    paymentMethodDb,
    transactionMock,
    txBooking,
    txCustomer,
    txCouponRedemption,
    txPayment,
    txBookingSlot,
    txCreditHistoryLog,
    txPaymentMethod,
    txBookingPaymentAllocation,
    debitMock,
    refundMock,
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    court: courtDb,
    courtSlot: courtSlotDb,
    courtSlotBlock: courtSlotBlockDb,
    booking: { findFirst: bookingFindFirstMock, findUnique: bookingFindUniqueMock },
    customer: customerDb,
    paymentMethod: paymentMethodDb,
    $transaction: transactionMock,
  },
}));

// `importOriginal` rather than a bare factory: bookings.ts now matches the
// balance-guard failure by type (`e instanceof InsufficientCreditError`), so
// the real class has to come through the mock or that check would be an
// `instanceof undefined` TypeError at runtime — exactly the regression this
// mock shape prevents.
vi.mock("@/lib/core/customers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/customers")>();
  return {
    ...actual,
    debitCustomerCreditTx: debitMock,
    refundCustomerCreditTx: refundMock,
  };
});

// I5: a coupon covering the entire subtotal is what drives `total` to 0 —
// mocked here (rather than exercised through the real coupons module and its
// own Prisma calls, which bookings.test.ts's prisma mock doesn't stand in
// for) so the zero-total routing tests below stay focused on
// createWalkInBooking's own decision, not coupons.ts's.
const couponsMocks = vi.hoisted(() => ({
  findCouponByCode: vi.fn().mockResolvedValue(null),
  lockAndCountCouponUses: vi.fn(),
  applyCoupon: vi.fn(),
  validateCouponForBooking: vi.fn(),
}));
vi.mock("@/lib/core/coupons", () => couponsMocks);

const {
  createCustomerBooking,
  createWalkInBooking,
  updateBooking,
  cancelBooking,
  quoteCustomerBooking,
  quoteWalkInBooking,
  BOOKING_HOLD_MINUTES,
  isStaffPendingBooking,
  confirmPendingBooking,
} = await import("./bookings");
const { InsufficientCreditError } = await import("./customers");
const { WALKIN_CUSTOMER_UUID } = await import("@/lib/walkin");

function resetMocks() {
  vi.clearAllMocks();
  // clearAllMocks clears calls but keeps implementations, and the balance-guard
  // tests below install a rejecting one — reset it so a rejection can't leak
  // into the next describe and fail it with an unrelated error.
  debitMock.mockReset();
  transactionMock.mockImplementation(async (cb: (tx: unknown) => unknown) =>
    cb({
      customer: txCustomer,
      booking: txBooking,
      couponRedemption: txCouponRedemption,
      payment: txPayment,
      bookingSlot: txBookingSlot,
      creditHistoryLog: txCreditHistoryLog,
      paymentMethod: txPaymentMethod,
      bookingPaymentAllocation: txBookingPaymentAllocation,
    }),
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
  // A plain confirmed booking with no discount already granted — the edit tests
  // that care about either override it.
  bookingFindUniqueMock.mockResolvedValue({
    id: BigInt(101),
    status: "confirmed",
    discountTotal: 0,
  });
  txBooking.update.mockResolvedValue({
    id: BigInt(101),
    bookingSlots: [],
    customer: { id: BigInt(7) },
    court: { branch: {} },
  });
  // creditBalance: 0 so splitPayment (now read for every holdForPayment
  // booking, not just the credits-waterfall tests) never sees `undefined` and
  // produces NaN — individual credits-waterfall tests override this balance.
  txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 0 });
  // Default balance for the many tests that never touch credit — individual
  // quoteCustomerBooking tests override this with their own balance.
  customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 0 });
  // Resolved by the `code` asked for, mirroring the seeded rows.
  paymentMethodDb.findUnique.mockImplementation(
    ({ where }: { where: { code: string } }) =>
      Promise.resolve({ id: where.code === "cash" ? BigInt(910) : BigInt(911) }),
  );
  // Two distinct payment-method rows, resolved by the `code` each lookup asks
  // for — mirrors the real idempotent-upsert seed rows.
  // Three distinct rows, not two: a counter split writes its bank half on the
  // method staff actually chose, so `cash` has to be distinguishable from
  // `khqr` or an allocation landing on the wrong one would still pass.
  txPaymentMethod.findUniqueOrThrow.mockImplementation(
    ({ where }: { where: { code: string } }) =>
      Promise.resolve({
        id:
          where.code === "credits"
            ? BigInt(900)
            : where.code === "khqr"
              ? BigInt(901)
              : BigInt(902),
        code: where.code,
      }),
  );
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

  // cancelBooking defaults: a clean cancel of an unpaid booking (no credit
  // debit, no confirmed Payment) — individual tests override the paid-source
  // mocks to exercise the refund paths.
  txBooking.updateMany.mockResolvedValue({ count: 1 });
  txBookingSlot.deleteMany.mockResolvedValue({ count: 0 });
  txCouponRedemption.updateMany.mockResolvedValue({ count: 0 });
  txPayment.findFirst.mockResolvedValue(null);
  txPayment.findMany.mockResolvedValue([]);
  txCreditHistoryLog.findFirst.mockResolvedValue(null);
  txCreditHistoryLog.findMany.mockResolvedValue([]);
  txBooking.findUniqueOrThrow.mockResolvedValue({
    id: BigInt(101),
    customerId: BigInt(7),
    total: 20,
    customer: { id: BigInt(7), creditBalance: 0 },
    court: { branch: {} },
    bookingSlots: [],
  });
  refundMock.mockResolvedValue({ balanceAfter: 0 });

  couponsMocks.findCouponByCode.mockResolvedValue(null);
  couponsMocks.lockAndCountCouponUses.mockResolvedValue({ usesAllTime: 0, usesByCustomer: 0 });
  couponsMocks.applyCoupon.mockReturnValue({ ok: false, reason: "not used in this test" });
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

describe("createWalkInBooking — a staff walk-in reports no credit applied", () => {
  beforeEach(resetMocks);

  it("reports creditApplied 0 for a walk-in that debits no credit", async () => {
    // Staff walk-ins are settled in person (cash/card at the desk) — the
    // booking debits nothing and holds nothing. Reporting `creditApplied:
    // total` for it told every caller that the customer's credits paid for a
    // booking their credits never touched.
    const result = await createWalkInBooking(
      { ...INPUT, customerId: "7", internalNote: null },
      BigInt(3),
    );

    expect(debitMock).not.toHaveBeenCalled();
    expect(result.creditApplied).toBe(0);
    expect(result.bankDue).toBe(0);
  });

  it("still reports the whole total as creditApplied when the booking really does debit credit", async () => {
    const result = await createWalkInBooking(
      { ...INPUT, customerId: "7", internalNote: null },
      BigInt(3),
      { debitCreditFromCustomer: true },
    );

    expect(debitMock).toHaveBeenCalledTimes(1);
    // One half-hour slot at the weekday full-court rate of $20/hour.
    expect(result.creditApplied).toBe(10);
    expect(result.bankDue).toBe(0);
  });
});

describe("createWalkInBooking — the counter payment method", () => {
  beforeEach(resetMocks);

  it("stores the resolved payment_methods row id on the booking", async () => {
    await createWalkInBooking(
      { ...INPUT, customerId: "7", internalNote: null, paymentMethod: "khqr" },
      BigInt(3),
    );

    expect(paymentMethodDb.findUnique).toHaveBeenCalledWith({
      where: { code: "khqr" },
    });
    expect(txBooking.create.mock.calls[0][0].data.paymentMethodId).toBe(
      BigInt(911),
    );
  });

  it("is resolved outside the booking transaction", async () => {
    // A payment method is configuration, not contended state, and every round
    // trip held inside the transaction counts against Prisma's interactive
    // timeout — the reason BOOKING_TRANSACTION_OPTIONS had to be raised at all.
    await createWalkInBooking(
      { ...INPUT, customerId: "7", internalNote: null, paymentMethod: "cash" },
      BigInt(3),
    );

    expect(paymentMethodDb.findUnique).toHaveBeenCalled();
    expect(txPaymentMethod.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it("writes null when staff recorded no method", async () => {
    await createWalkInBooking(
      { ...INPUT, customerId: "7", internalNote: null },
      BigInt(3),
    );

    expect(paymentMethodDb.findUnique).not.toHaveBeenCalled();
    expect(txBooking.create.mock.calls[0][0].data.paymentMethodId).toBeNull();
  });

  it("refuses with a 422 naming the code when the method row is missing", async () => {
    // A database provisioned without the seed: `findUniqueOrThrow` would have
    // surfaced P2025 to staff as a bare 500 with nothing to act on.
    paymentMethodDb.findUnique.mockResolvedValue(null);

    await expect(
      createWalkInBooking(
        { ...INPUT, customerId: "7", internalNote: null, paymentMethod: "cash" },
        BigInt(3),
      ),
    ).rejects.toMatchObject({ status: 422, message: expect.stringContaining("cash") });
    expect(txBooking.create).not.toHaveBeenCalled();
  });

  it("never records a counter method for a Mini App booking — only what the waterfall billed", async () => {
    await createCustomerBooking(INPUT, BigInt(7));

    expect(paymentMethodDb.findUnique).not.toHaveBeenCalled();
    // The all-credits path: `credits`, never cash.
    expect(txBooking.create.mock.calls[0][0].data.paymentMethodId).toBe(
      BigInt(900),
    );
  });
});

describe("createCustomerBooking — the balance guard is matched by type, not by message", () => {
  beforeEach(resetMocks);

  it("maps InsufficientCreditError to a 402 BookingError", async () => {
    debitMock.mockRejectedValue(new InsufficientCreditError());

    await expect(createCustomerBooking(INPUT, BigInt(7))).rejects.toMatchObject({
      status: 402,
      message: "Insufficient credit balance.",
    });
  });

  it("does NOT map a plain Error that merely happens to carry the same text", async () => {
    // Money code must not decide anything by string comparison: a reworded
    // message would silently reopen this, and an unrelated failure wearing
    // the same text would be laundered into a customer-facing 402. Only the
    // typed error is the balance guard.
    debitMock.mockRejectedValue(new Error("Insufficient credit balance."));

    const err = await createCustomerBooking(INPUT, BigInt(7)).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toHaveProperty("status");
    expect(err.name).toBe("Error");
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

describe("createCustomerBooking — records how the booking was paid", () => {
  // The admin Edit Booking drawer seeds its Cash/KHQR control from
  // `booking.paymentMethod`. A Mini App booking used to be written with it
  // null, so staff opened a KHQR-paid booking and saw nothing selected.
  beforeEach(resetMocks);

  it("records khqr when there is a bank remainder", async () => {
    await createCustomerBooking(INPUT, BigInt(7), { paymentMethod: "aba" });

    expect(txBooking.create.mock.calls[0][0].data.paymentMethodId).toBe(
      BigInt(901),
    );
  });

  it("records khqr on a credits + bank split too", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(7),
      creditBalance: 5,
    });
    await createCustomerBooking(INPUT, BigInt(7), { paymentMethod: "aba" });

    expect(txBooking.create.mock.calls[0][0].data.paymentMethodId).toBe(
      BigInt(901),
    );
  });

  it("records credits when the balance covers the whole total", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(7),
      creditBalance: 100,
    });
    await createCustomerBooking(INPUT, BigInt(7), { paymentMethod: "aba" });

    expect(txBooking.create.mock.calls[0][0].data.paymentMethodId).toBe(
      BigInt(900),
    );
  });
});

describe("createCustomerBooking — the credits waterfall", () => {
  beforeEach(() => {
    resetMocks();
    // Rate 48/hr so one half-hour block (INPUT's shape) prices to a $24
    // subtotal — the number every comment below is written against.
    courtSlotDb.findFirst.mockResolvedValue({
      id: BigInt(50),
      weekdayFullCourtRate: 48,
      weekdayPerPersonRate: 5,
      weekendFullCourtRate: 48,
      weekendPerPersonRate: 5,
      holidayFullCourtRate: 48,
      holidayPerPersonRate: 5,
    });
  });

  function selection() {
    return { ...INPUT };
  }

  /* The balance is read inside the transaction, so this is the number that
   * decides — not the one the customer was shown on the payment step. */
  it("spends the balance and leaves the remainder to the bank", async () => {
    // customer balance 15, booking total 24
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    const booking = await createCustomerBooking(selection(), BigInt(7), {
      paymentMethod: "aba",
    });

    expect(booking.creditApplied).toBe(15);
    expect(booking.bankDue).toBe(9);
  });

  /* The load-bearing rule. The customer leaves for the ABA app and may never
   * come back; debiting here would strand their credit against a booking that
   * expires. settlePayment debits instead (Task 5).
   *
   * Asserted against the real seam (`debitCustomerCreditTx`, mocked here as
   * `debitMock`) rather than `txCustomer`/`txCreditHistoryLog` — the credits
   * path in this very file (`createCustomerBooking — credits path`, above)
   * proves `debitMock` is what actually fires when a debit happens, so a
   * regression that debited here would be caught by this exact assertion. */
  it("does NOT debit the balance when a bank remainder is still owed", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    await createCustomerBooking(selection(), BigInt(7), { paymentMethod: "aba" });

    expect(debitMock).not.toHaveBeenCalled();
    // Anchor: "no debit" only proves something if the split path actually
    // ran. Without this, a regression that zeroed the balance read (so the
    // booking silently fell onto the all-bank branch, or worse stopped
    // splitting entirely) would still leave debitMock uncalled and this test
    // green for the wrong reason.
    expect(txBookingPaymentAllocation.create).toHaveBeenCalledTimes(2);
  });

  it("writes one allocation per method for a split booking, on the right method and with the coupon on the credit row only", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    await createCustomerBooking(selection(), BigInt(7), { paymentMethod: "aba" });

    const written = txBookingPaymentAllocation.create.mock.calls.map((c) => c[0].data);
    expect(written).toHaveLength(2);
    // Pinned to the rows themselves, not a sorted list of bare amounts —
    // sorting the amounts would pass even if the credit amount landed on the
    // khqr row and the bank amount landed on the credits row. The mocked
    // txPaymentMethod resolves credits -> 900, khqr -> 901 (see resetMocks).
    expect(written).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          paymentMethodId: BigInt(900),
          amount: 15,
          couponId: null,
          status: "pending",
          isActive: true,
        }),
        expect.objectContaining({
          paymentMethodId: BigInt(901),
          amount: 9,
          couponId: null,
          status: "pending",
          isActive: true,
        }),
      ]),
    );
  });

  /* Allocations exist to record credit that has been promised but not yet
   * spent. A booking paid entirely by credit has no such state — its
   * CreditHistoryLog debit is the record — so it writes none. */
  it("writes no allocations when credit covers the whole booking — confirms immediately and debits instead", async () => {
    // balance 40, total 24
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 40 });

    await createCustomerBooking(selection(), BigInt(7), { paymentMethod: "aba" });

    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();

    // Positive routing, not just the absence of allocations: re-gating on
    // bankDue (rather than total) means a balance covering the whole
    // booking confirms immediately and debits credit, the same as it would
    // for an explicit `paymentMethod: "credits"` request — it no longer
    // holds the court for an ABA checkout that bankDue says isn't needed.
    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("confirmed");
    expect(data.holdExpiresAt).toBeNull();
    expect(debitMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      24,
      expect.objectContaining({ action: "Booking payment" }),
    );
  });

  it("writes no allocations when no credit is used at all", async () => {
    // balance 0, total 24
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 0 });

    await createCustomerBooking(selection(), BigInt(7), { paymentMethod: "aba" });

    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });
});

// I5: a coupon covering the whole subtotal takes `total` to 0. ABA will not
// accept an amount: "0.00" checkout, but by the time createBookingPayment
// would discover that, the booking already exists and holds the court — the
// customer's retry then collides with their own hold. The fix is to route a
// $0 booking to the credits path (confirmed immediately, debiting $0)
// regardless of which paymentMethod was requested.
describe("createCustomerBooking — I5 zero-total routing", () => {
  beforeEach(resetMocks);

  const ZERO_TOTAL_INPUT = { ...INPUT, redeemCode: "FREE100" };

  function mockFullDiscountCoupon() {
    couponsMocks.findCouponByCode.mockResolvedValue({
      id: BigInt(77),
      redeemCode: "FREE100",
      name: "100% off",
      discountType: "percent",
      discountValue: 100,
      rules: {},
    });
    couponsMocks.applyCoupon.mockReturnValue({
      ok: true,
      couponId: BigInt(77),
      redeemCode: "FREE100",
      name: "100% off",
      discountType: "percent",
      discountValue: 100,
      discount: 10, // matches the $10 subtotal INPUT prices to (one half-hour block at $20/hr)
    });
  }

  it("confirms immediately and debits credit — never holds — when an ABA request's total is $0", async () => {
    mockFullDiscountCoupon();

    await createCustomerBooking(ZERO_TOTAL_INPUT, BigInt(7), { paymentMethod: "aba" });

    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.total).toBe(0);
    expect(data.status).toBe("confirmed");
    expect(data.holdExpiresAt).toBeNull();
    expect(debitMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      0,
      expect.objectContaining({ action: "Booking payment" }),
    );
  });

  it("still holds for payment when the ABA request's total is greater than $0 (unchanged)", async () => {
    // No coupon applied — the ordinary $10 ABA hold path.
    await createCustomerBooking(INPUT, BigInt(7), { paymentMethod: "aba" });

    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("pending");
    expect(debitMock).not.toHaveBeenCalled();
  });
});

// C1: cancelling an ABA-paid booking used to refund $0, because the refund
// decision only ever looked for a negative credit-ledger row — an ABA-paid
// booking writes none (ARCHITECTURE.md line 102). cancelBooking must now also
// look for a confirmed Payment row and fold it into the refund.
describe("cancelBooking — refund considers both paid sources (C1)", () => {
  beforeEach(resetMocks);

  it("refunds the credit debit exactly as before when the booking was paid with credits (unchanged)", async () => {
    txCreditHistoryLog.findMany.mockResolvedValue([{ amount: -20 }]);
    txPayment.findFirst.mockResolvedValue(null);
    txBooking.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(101),
      customerId: BigInt(7),
      total: 20,
      customer: { id: BigInt(7), creditBalance: 0 },
      court: { branch: {} },
      bookingSlots: [],
    });
    refundMock.mockResolvedValue({ balanceAfter: 20 });

    const result = await cancelBooking(BigInt(101), null, { refundCreditToCustomer: true });

    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      20,
      expect.objectContaining({ action: "Booking refund", bookingId: BigInt(101) }),
    );
    expect(result.refunded).toBe(20);
  });

  it("refunds the confirmed Payment amount when the booking was paid via ABA (no ledger row at all)", async () => {
    txCreditHistoryLog.findMany.mockResolvedValue([]);
    txPayment.findFirst.mockResolvedValue({ amount: 20, status: "confirmed", purpose: "booking" });
    txBooking.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(101),
      customerId: BigInt(7),
      total: 20,
      customer: { id: BigInt(7), creditBalance: 0 },
      court: { branch: {} },
      bookingSlots: [],
    });
    refundMock.mockResolvedValue({ balanceAfter: 20 });

    const result = await cancelBooking(BigInt(101), null, { refundCreditToCustomer: true });

    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      20,
      expect.objectContaining({ action: "Booking refund", bookingId: BigInt(101) }),
    );
    expect(result.refunded).toBe(20);
  });

  it("looks the confirmed Payment up scoped to purpose: booking and status: confirmed", async () => {
    await cancelBooking(BigInt(101), null, { refundCreditToCustomer: true });

    expect(txPayment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { bookingId: BigInt(101), purpose: "booking", status: "confirmed" },
      }),
    );
  });

  it("writes exactly one ledger entry and refunds only the total when both a credit debit and a confirmed Payment are present", async () => {
    // Shouldn't happen in practice (a booking is paid from exactly one
    // source), but the refund must still never double-count or exceed the
    // booking total.
    txCreditHistoryLog.findMany.mockResolvedValue([{ amount: -12 }]);
    txPayment.findFirst.mockResolvedValue({ amount: 20, status: "confirmed", purpose: "booking" });
    txBooking.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(101),
      customerId: BigInt(7),
      total: 20,
      customer: { id: BigInt(7), creditBalance: 0 },
      court: { branch: {} },
      bookingSlots: [],
    });
    refundMock.mockResolvedValue({ balanceAfter: 20 });

    const result = await cancelBooking(BigInt(101), null, { refundCreditToCustomer: true });

    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(result.refunded).toBe(20);
  });

  // Booking modifications (2026-09-26): the extra paid by ABA for a pricier
  // change is a second confirmed payment, purpose "modification". Only an
  // APPLIED change counts — a credited one was already refunded as credit.
  it("adds the ABA part of an applied pricier change to the refund", async () => {
    txCreditHistoryLog.findMany.mockResolvedValue([{ amount: -5 }]);
    txPayment.findFirst.mockResolvedValue({ amount: 24, status: "confirmed", purpose: "booking" });
    txPayment.findMany.mockResolvedValue([{ amount: 7 }]);
    txBooking.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(101),
      customerId: BigInt(7),
      total: 36,
      customer: { id: BigInt(7), creditBalance: 0 },
      court: { branch: {} },
      bookingSlots: [],
    });
    refundMock.mockResolvedValue({ balanceAfter: 36 });

    const result = await cancelBooking(BigInt(101), null, { refundCreditToCustomer: true });

    expect(result.refunded).toBe(36);
    expect(txPayment.findMany).toHaveBeenCalledWith({
      where: {
        bookingId: BigInt(101),
        purpose: "modification",
        status: "confirmed",
        modification: { status: "applied" },
      },
    });
  });

  it("refunds nothing, and never calls refundCustomerCreditTx, when neither source paid anything", async () => {
    txCreditHistoryLog.findMany.mockResolvedValue([]);
    txPayment.findFirst.mockResolvedValue(null);

    const result = await cancelBooking(BigInt(101), null, { refundCreditToCustomer: true });

    expect(refundMock).not.toHaveBeenCalled();
    expect(result.refunded).toBe(0);
  });

  it("skips both paid-source lookups and never refunds when the caller doesn't opt in", async () => {
    await cancelBooking(BigInt(101), BigInt(9));

    expect(txPayment.findFirst).not.toHaveBeenCalled();
    expect(txCreditHistoryLog.findMany).not.toHaveBeenCalled();
    expect(refundMock).not.toHaveBeenCalled();
  });
});

describe("quoteCustomerBooking — the credits waterfall", () => {
  beforeEach(resetMocks);

  it("reports how much credit applies and what the bank is left to take", async () => {
    // A $24 court fee (rate 48/hr, one half-hour block billed at half that)
    // against a $15 balance: the customer sees both halves before they
    // commit to anything.
    courtSlotDb.findFirst.mockResolvedValue({
      id: BigInt(50),
      weekdayFullCourtRate: 48,
      weekdayPerPersonRate: 5,
      weekendFullCourtRate: 48,
      weekendPerPersonRate: 5,
      holidayFullCourtRate: 48,
      holidayPerPersonRate: 5,
    });
    customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 15 });

    const quote = await quoteCustomerBooking(
      { courtId: "1", date: "2026-09-20", hours: ["18:00"], pricingMode: "full_court", peopleCount: 1 },
      BigInt(7),
    );

    expect(quote.total).toBe(24);
    expect(quote.creditApplied).toBe(15);
    expect(quote.bankDue).toBe(9);
  });

  it("computes the split against the discounted total, not the subtotal, when a coupon is applied", async () => {
    // subTotal $24 (same rate 48/hr as above), a $9 coupon discount brings
    // total to $15, and a $20 balance sits BETWEEN the two: if the split were
    // ever computed against subTotal (24) by mistake, creditApplied would
    // come out 20 and bankDue 4 instead of the correct 15 / 0 — so this
    // fails loudly if that regresses.
    courtSlotDb.findFirst.mockResolvedValue({
      id: BigInt(50),
      weekdayFullCourtRate: 48,
      weekdayPerPersonRate: 5,
      weekendFullCourtRate: 48,
      weekendPerPersonRate: 5,
      holidayFullCourtRate: 48,
      holidayPerPersonRate: 5,
    });
    customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 20 });
    couponsMocks.validateCouponForBooking.mockResolvedValue({
      ok: true,
      couponId: BigInt(88),
      redeemCode: "SAVE9",
      name: "$9 off",
      discountType: "amount",
      discountValue: 9,
      discount: 9,
    });

    const quote = await quoteCustomerBooking(
      {
        courtId: "1",
        date: "2026-09-20",
        hours: ["18:00"],
        pricingMode: "full_court",
        peopleCount: 1,
        redeemCode: "SAVE9",
      },
      BigInt(7),
    );

    expect(quote.subTotal).toBe(24);
    expect(quote.discount).toBe(9);
    expect(quote.total).toBe(15);
    expect(quote.creditApplied).toBe(15);
    expect(quote.bankDue).toBe(0);
  });
});

/* Paying a walk-in with the customer's credit balance at the counter.
 *
 * Deliberately a DIFFERENT option from `debitCreditFromCustomer`: that one
 * means "credit pays the entire total, or the balance guard refuses the
 * booking", which is what the Mini App's credits path relies on. A counter
 * split means "credit pays what it can, staff collect the rest in person" —
 * folding the two together would let a Mini App customer confirm a booking
 * their balance only half covers. */
describe("createWalkInBooking — paying at the counter with credit", () => {
  beforeEach(() => {
    resetMocks();
    // 48/hr so INPUT's single half-hour block prices to a $24 subtotal — the
    // number every comment below is written against.
    courtSlotDb.findFirst.mockResolvedValue({
      id: BigInt(50),
      weekdayFullCourtRate: 48,
      weekdayPerPersonRate: 5,
      weekendFullCourtRate: 48,
      weekendPerPersonRate: 5,
      holidayFullCourtRate: 48,
      holidayPerPersonRate: 5,
    });
  });

  function walkIn(over: Record<string, unknown> = {}) {
    return {
      ...INPUT,
      customerId: "7",
      internalNote: null,
      paymentMethod: "credits" as const,
      ...over,
    };
  }

  it("debits only what the balance covers and leaves the rest for the counter", async () => {
    // balance 15, total 24
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    const booking = await createWalkInBooking(
      walkIn({ remainderPaymentMethod: "cash" }),
      BigInt(3),
      { counterSplitWithCredit: true },
    );

    expect(booking.creditApplied).toBe(15);
    expect(booking.bankDue).toBe(9);
    // The debit is for the credit half only. Debiting `total` here would
    // overdraw — or, with the balance guard, refuse a booking staff are about
    // to collect the remainder for in cash.
    expect(debitMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      15,
      expect.objectContaining({ action: "Booking payment" }),
    );
  });

  it("confirms the booking rather than holding a court for a payment already taken", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    await createWalkInBooking(walkIn({ remainderPaymentMethod: "cash" }), BigInt(3), {
      counterSplitWithCredit: true,
    });

    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("confirmed");
    expect(data.holdExpiresAt).toBeNull();
  });

  it("writes the bank half on the counter method staff chose, both halves already settled", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    await createWalkInBooking(walkIn({ remainderPaymentMethod: "cash" }), BigInt(3), {
      counterSplitWithCredit: true,
    });

    const written = txBookingPaymentAllocation.create.mock.calls.map((c) => c[0].data);
    expect(written).toHaveLength(2);
    // credits -> 900, cash -> 902 (see resetMocks). Pinned to the rows rather
    // than to a sorted list of amounts, so a bank amount landing on the credit
    // row can't pass. `confirmed`, not `pending`: unlike an ABA split, both
    // halves are in hand the moment staff save.
    expect(written).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          paymentMethodId: BigInt(900),
          amount: 15,
          status: "confirmed",
          isActive: true,
        }),
        expect.objectContaining({
          paymentMethodId: BigInt(902),
          amount: 9,
          status: "confirmed",
          isActive: true,
        }),
      ]),
    );
  });

  it("writes no allocations when the balance covers the whole booking", async () => {
    // balance 40, total 24 — nothing is left for the counter, so there is no
    // split to record. The CreditHistoryLog debit is the whole story.
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 40 });

    const booking = await createWalkInBooking(walkIn(), BigInt(3), {
      counterSplitWithCredit: true,
    });

    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
    expect(booking.creditApplied).toBe(24);
    expect(booking.bankDue).toBe(0);
    expect(debitMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      24,
      expect.objectContaining({ action: "Booking payment" }),
    );
  });

  it("refuses a 422 when the customer has no credit at all", async () => {
    // Credit that contributes nothing is not a payment method — saving this
    // would record a `credits` booking with a $0 credit allocation and the
    // entire total quietly owed at the desk.
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 0 });

    await expect(
      createWalkInBooking(walkIn({ remainderPaymentMethod: "cash" }), BigInt(3), {
        counterSplitWithCredit: true,
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("refuses a 422 when a remainder is due but staff chose no method for it", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    await expect(
      createWalkInBooking(walkIn(), BigInt(3), { counterSplitWithCredit: true }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("refuses the shared walk-in placeholder customer", async () => {
    // The seeded placeholder stands in for every anonymous guest, so its
    // balance belongs to nobody. Spending it would let one guest's top-up pay
    // for the next guest's court, with no ledger anyone could dispute.
    txCustomer.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(1),
      uuid: WALKIN_CUSTOMER_UUID,
      creditBalance: 100,
    });

    await expect(
      createWalkInBooking(
        walkIn({ customerId: "1", remainderPaymentMethod: "cash" }),
        BigInt(3),
        { counterSplitWithCredit: true },
      ),
    ).rejects.toMatchObject({ status: 422 });
    expect(debitMock).not.toHaveBeenCalled();
  });

  it("leaves the whole-total meaning of debitCreditFromCustomer alone", async () => {
    // The Mini App's guarantee: `debitCreditFromCustomer` still debits the
    // FULL total, so a balance that doesn't cover it is refused by the guard
    // rather than silently half-paying the booking. If this ever starts
    // debiting only `creditApplied`, a customer confirms a court they part-paid.
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 1 });

    await createWalkInBooking(walkIn({ paymentMethod: null }), BigInt(3), {
      debitCreditFromCustomer: true,
    });

    expect(debitMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      24,
      expect.objectContaining({ action: "Booking payment" }),
    );
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });
});

describe("updateBooking — a credit booking keeps its method", () => {
  beforeEach(resetMocks);

  it("records credits as the method without debiting anything", async () => {
    // Editing a booking never re-settles it (`updateBooking` leaves collected
    // money alone by design). Before `credits` was accepted here, re-saving a
    // credit booking from the drawer wrote paymentMethodId: null and lost the
    // record of how it was paid.
    await updateBooking(
      BigInt(101),
      {
        ...INPUT,
        customerId: "7",
        internalNote: null,
        paymentMethod: "credits" as const,
      },
      BigInt(3),
    );

    expect(paymentMethodDb.findUnique).toHaveBeenCalledWith({ where: { code: "credits" } });
    expect(debitMock).not.toHaveBeenCalled();
  });
});

/* The admin-side twin of quoteCustomerBooking, behind the walk-in drawer's
 * promo APPLY button. Same rate card and the same coupon rules — the only
 * differences are the ones the two surfaces genuinely have: staff name the
 * customer and may override the rate tier. */
describe("quoteWalkInBooking — the promo preview behind the drawer's APPLY", () => {
  beforeEach(() => {
    resetMocks();
    courtSlotDb.findFirst.mockResolvedValue({
      id: BigInt(50),
      weekdayFullCourtRate: 48,
      weekdayPerPersonRate: 5,
      weekendFullCourtRate: 48,
      weekendPerPersonRate: 5,
      // Distinct from the weekday rate, so a quote that silently ignored the
      // staff's tier override would price at 24 instead of 30 and fail below.
      holidayFullCourtRate: 60,
      holidayPerPersonRate: 9,
    });
  });

  it("prices the selection at the rate tier staff chose", async () => {
    customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 0 });

    const quote = await quoteWalkInBooking({
      ...INPUT,
      customerId: "7",
      internalNote: null,
      rateTier: "holiday" as const,
    });

    expect(quote.subTotal).toBe(30);
    expect(quote.total).toBe(30);
    expect(quote.discount).toBe(0);
    expect(quote.coupon).toBeNull();
  });

  it("reports how much of the total the customer's credit would cover", async () => {
    customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 10 });

    const quote = await quoteWalkInBooking({
      ...INPUT,
      customerId: "7",
      internalNote: null,
    });

    expect(quote.creditApplied).toBe(10);
    expect(quote.bankDue).toBe(14);
  });

  it("splits against the discounted total, not the subtotal, when a code applies", async () => {
    customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 10 });
    couponsMocks.validateCouponForBooking.mockResolvedValue({
      ok: true,
      discount: 4,
      redeemCode: "WEEKEND20",
      name: "Weekend 20%",
      discountType: "fixed",
      discountValue: 4,
    });

    const quote = await quoteWalkInBooking({
      ...INPUT,
      customerId: "7",
      internalNote: null,
      redeemCode: "WEEKEND20",
    });

    expect(quote.total).toBe(20);
    expect(quote.creditApplied).toBe(10);
    // 10 against the $20 discounted total, not the $24 subtotal.
    expect(quote.bankDue).toBe(10);
  });

  it("refuses a 422 carrying the reason when the code doesn't apply", async () => {
    customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 0 });
    couponsMocks.validateCouponForBooking.mockResolvedValue({
      ok: false,
      reason: "That code has expired.",
    });

    await expect(
      quoteWalkInBooking({
        ...INPUT,
        customerId: "7",
        internalNote: null,
        redeemCode: "OLD",
      }),
    ).rejects.toMatchObject({ status: 422, message: "That code has expired." });
  });

  it("judges the code against the customer staff picked, not the signed-in user", async () => {
    customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 0 });
    couponsMocks.validateCouponForBooking.mockResolvedValue({
      ok: true,
      discount: 4,
      redeemCode: "WEEKEND20",
      name: "Weekend 20%",
      discountType: "fixed",
      discountValue: 4,
    });

    await quoteWalkInBooking({
      ...INPUT,
      customerId: "7",
      internalNote: null,
      redeemCode: "WEEKEND20",
    });

    // `usePerUser` is counted per customer, so quoting against anyone else
    // would show staff a discount the save then refuses.
    expect(couponsMocks.validateCouponForBooking).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: BigInt(7) }),
    );
  });
});

/* Staff can choose HOW MUCH credit a walk-in spends (2026-09-25): the drawer
 * sends `creditAmount`; without it the booking spends whatever the balance
 * covers, exactly as before. Re-judged here against the balance read inside
 * the transaction — the drawer's limits are never trusted on a money path. */
describe("createWalkInBooking — a chosen amount of credit", () => {
  beforeEach(() => {
    resetMocks();
    // $24 total, as in the counter-credit block above.
    courtSlotDb.findFirst.mockResolvedValue({
      id: BigInt(50),
      weekdayFullCourtRate: 48,
      weekdayPerPersonRate: 5,
      weekendFullCourtRate: 48,
      weekendPerPersonRate: 5,
      holidayFullCourtRate: 48,
      holidayPerPersonRate: 5,
    });
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 40 });
  });

  function walkIn(over: Record<string, unknown> = {}) {
    return {
      ...INPUT,
      customerId: "7",
      internalNote: null,
      paymentMethod: "credits" as const,
      ...over,
    };
  }

  it("debits exactly the chosen amount and splits the rest onto the counter method", async () => {
    const booking = await createWalkInBooking(
      walkIn({ creditAmount: 10, remainderPaymentMethod: "cash" }),
      BigInt(3),
      { counterSplitWithCredit: true },
    );

    expect(booking.creditApplied).toBe(10);
    expect(booking.bankDue).toBe(14);
    expect(debitMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      10,
      expect.objectContaining({ action: "Booking payment" }),
    );
    const amounts = txBookingPaymentAllocation.create.mock.calls.map((c) =>
      Number(c[0].data.amount),
    );
    expect(amounts.sort((a, b) => a - b)).toEqual([10, 14]);
  });

  it("pays the whole booking when the chosen amount is the full total", async () => {
    const booking = await createWalkInBooking(
      walkIn({ creditAmount: 24 }),
      BigInt(3),
      { counterSplitWithCredit: true },
    );

    expect(booking.creditApplied).toBe(24);
    expect(booking.bankDue).toBe(0);
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it.each([
    [50, "more than"],
    [25, "more than"],
    [0, "greater than"],
  ])("refuses %s with a 422 and debits nothing", async (amount, fragment) => {
    await expect(
      createWalkInBooking(
        walkIn({ creditAmount: amount, remainderPaymentMethod: "cash" }),
        BigInt(3),
        { counterSplitWithCredit: true },
      ),
    ).rejects.toMatchObject({ status: 422, message: expect.stringContaining(fragment) });
    expect(debitMock).not.toHaveBeenCalled();
  });

  it("still requires a counter method for the part credit doesn't cover", async () => {
    await expect(
      createWalkInBooking(walkIn({ creditAmount: 10 }), BigInt(3), {
        counterSplitWithCredit: true,
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("ignores creditAmount when the booking isn't paid with credit", async () => {
    const booking = await createWalkInBooking(
      walkIn({ paymentMethod: "cash", creditAmount: 10 }),
      BigInt(3),
    );

    expect(booking.creditApplied).toBe(0);
    expect(debitMock).not.toHaveBeenCalled();
  });
});

/* Phone bookings (2026-09-25): staff save a booking as "Pay later" — it is
 * `pending`, holds its court with NO hold expiry (so the ABA sweep never
 * touches it), and is confirmed later by Mark as Paid. Only a STAFF pending
 * booking may be confirmed or cancelled by hand; a Mini App booking waiting
 * for ABA must never be. */
describe("isStaffPendingBooking", () => {
  it("is a staff-made pending booking with no hold expiry", () => {
    expect(isStaffPendingBooking({ status: "pending", createdBy: BigInt(3), holdExpiresAt: null })).toBe(true);
    expect(isStaffPendingBooking({ status: "pending", createdBy: "3", holdExpiresAt: null })).toBe(true);
  });

  it("is never a Mini App booking waiting for ABA", () => {
    expect(
      isStaffPendingBooking({ status: "pending", createdBy: null, holdExpiresAt: new Date() }),
    ).toBe(false);
    expect(isStaffPendingBooking({ status: "pending", createdBy: null, holdExpiresAt: null })).toBe(false);
  });

  it("is never a booking in any other status", () => {
    expect(isStaffPendingBooking({ status: "confirmed", createdBy: BigInt(3), holdExpiresAt: null })).toBe(false);
  });
});

describe("createWalkInBooking — Pay later", () => {
  beforeEach(() => {
    resetMocks();
    // $24 total, as in the counter-credit blocks.
    courtSlotDb.findFirst.mockResolvedValue({
      id: BigInt(50),
      weekdayFullCourtRate: 48,
      weekdayPerPersonRate: 5,
      weekendFullCourtRate: 48,
      weekendPerPersonRate: 5,
      holidayFullCourtRate: 48,
      holidayPerPersonRate: 5,
    });
  });

  function walkIn(over: Record<string, unknown> = {}) {
    return { ...INPUT, customerId: "7", internalNote: null, ...over };
  }

  it("saves a phone booking as pending with no hold expiry, no method and nothing charged", async () => {
    await createWalkInBooking(walkIn({ paymentMethod: "pay_later" }), BigInt(3), {
      payLater: true,
    });

    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("pending");
    expect(data.holdExpiresAt).toBeNull();
    expect(data.paymentMethodId).toBeNull();
    expect(debitMock).not.toHaveBeenCalled();
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("spends chosen credit now and leaves the rest pending, recording only the credit part", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    const booking = await createWalkInBooking(
      walkIn({ paymentMethod: "credits", remainderPaymentMethod: "pay_later" }),
      BigInt(3),
      { counterSplitWithCredit: true, payLater: true },
    );

    expect(booking.creditApplied).toBe(15);
    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("pending");
    expect(data.holdExpiresAt).toBeNull();
    expect(debitMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      15,
      expect.objectContaining({ action: "Booking payment" }),
    );
    const rows = txBookingPaymentAllocation.create.mock.calls.map((c) => c[0].data);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ paymentMethodId: BigInt(900), amount: 15, status: "confirmed" });
  });

  it("confirms straight away when the credit covers the whole booking", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 40 });

    await createWalkInBooking(
      walkIn({ paymentMethod: "credits", remainderPaymentMethod: "pay_later" }),
      BigInt(3),
      { counterSplitWithCredit: true, payLater: true },
    );

    expect(txBooking.create.mock.calls[0][0].data.status).toBe("confirmed");
  });

  it("leaves an ordinary cash walk-in confirmed", async () => {
    await createWalkInBooking(walkIn({ paymentMethod: "cash" }), BigInt(3));

    expect(txBooking.create.mock.calls[0][0].data.status).toBe("confirmed");
  });
});

/* Mark as Paid (2026-09-25): a staff pending booking becomes confirmed when
 * the customer pays at the desk — before, during or after the session — on
 * Cash or KHQR. A conditional claim, so two staff (or a Mark as Paid racing
 * a Cancel) can't both win. */
describe("confirmPendingBooking — Mark as Paid", () => {
  beforeEach(() => {
    resetMocks();
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    // The booking as read after the claim — no credit spent unless a test says so.
    txBooking.findUniqueOrThrow.mockResolvedValue(pending({ status: "confirmed" }));
  });

  function pending(over: Record<string, unknown> = {}) {
    return {
      id: BigInt(101),
      status: "pending",
      createdBy: BigInt(3),
      holdExpiresAt: null,
      branchId: BigInt(2),
      subTotal: 24,
      discountTotal: 0,
      total: 24,
      couponId: null,
      customerId: BigInt(7),
      customer: { uuid: "cust-7", creditBalance: 40 },
      paymentMethodId: null,
      paymentAllocations: [],
      ...over,
    };
  }

  it("confirms on the chosen method with the reference, via a conditional claim", async () => {
    txBooking.findUnique.mockResolvedValue(pending());

    await confirmPendingBooking(
      BigInt(101),
      { status: "confirmed", paymentMethod: "cash", paymentReference: "TX-1" },
      BigInt(3),
    );

    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(101), status: "pending", createdBy: { not: null }, holdExpiresAt: null },
      data: expect.objectContaining({
        status: "confirmed",
        paymentReference: "TX-1",
        updatedBy: BigInt(3),
      }),
    });
    expect(txBooking.update).toHaveBeenCalledWith({
      where: { id: BigInt(101) },
      data: { paymentMethodId: BigInt(910) },
    });
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("keeps an existing reference when none is given", async () => {
    txBooking.findUnique.mockResolvedValue(pending());

    await confirmPendingBooking(BigInt(101), { status: "confirmed", paymentMethod: "khqr" }, BigInt(3));

    const data = txBooking.updateMany.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("paymentReference");
    expect(txBooking.update.mock.calls[0][0].data.paymentMethodId).toBe(BigInt(911));
  });

  it("after credit + Pay later, records the rest on the chosen method and keeps the credits method", async () => {
    txBooking.findUnique.mockResolvedValue(
      pending({
        paymentMethodId: BigInt(900),
        paymentAllocations: [
          { status: "confirmed", amount: 15, paymentMethod: { code: "credits" } },
        ],
      }),
    );

    txBooking.findUniqueOrThrow.mockResolvedValue(
      pending({
        status: "confirmed",
        paymentMethodId: BigInt(900),
        paymentAllocations: [
          { status: "confirmed", amount: 15, paymentMethod: { code: "credits" } },
        ],
      }),
    );

    await confirmPendingBooking(BigInt(101), { status: "confirmed", paymentMethod: "khqr" }, BigInt(3));

    // The credits method stays; only the rest is recorded on KHQR.
    expect(txBooking.update).not.toHaveBeenCalled();
    expect(txBookingPaymentAllocation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        bookingId: BigInt(101),
        paymentMethodId: BigInt(911),
        amount: 9,
        status: "confirmed",
      }),
    });
  });

  /* Review finding: the remainder must come from the booking AS CLAIMED. An
   * edit that commits between an early read and the claim (staff A adds an
   * hour while staff B presses Mark as Paid) would otherwise be charged at
   * the old price. So the claim runs first and the total is read after it. */
  it("prices the remainder from the booking as read after the claim", async () => {
    const calls: string[] = [];
    txBooking.findUnique.mockImplementation(async () => {
      calls.push("read");
      return pending({
        paymentMethodId: BigInt(900),
        paymentAllocations: [{ status: "confirmed", amount: 15, paymentMethod: { code: "credits" } }],
      });
    });
    txBooking.updateMany.mockImplementation(async () => {
      calls.push("claim");
      return { count: 1 };
    });
    // After the claim the edit has landed: $30 now, not $24.
    txBooking.findUniqueOrThrow.mockImplementation(async () => {
      calls.push("read-after-claim");
      return pending({
        status: "confirmed",
        total: 30,
        paymentMethodId: BigInt(900),
        paymentAllocations: [{ status: "confirmed", amount: 15, paymentMethod: { code: "credits" } }],
      });
    });

    await confirmPendingBooking(BigInt(101), { status: "confirmed", paymentMethod: "cash" }, BigInt(3));

    expect(calls.indexOf("claim")).toBeLessThan(calls.indexOf("read-after-claim"));
    expect(txBookingPaymentAllocation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ paymentMethodId: BigInt(910), amount: 15, status: "confirmed" }),
    });
  });

  it("409s when another staff member already confirmed or cancelled it", async () => {
    txBooking.findUnique.mockResolvedValue(pending());
    txBooking.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      confirmPendingBooking(BigInt(101), { status: "confirmed", paymentMethod: "cash" }, BigInt(3)),
    ).rejects.toMatchObject({ status: 409 });
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("refuses a Mini App booking waiting for ABA", async () => {
    txBooking.findUnique.mockResolvedValue(
      pending({ createdBy: null, holdExpiresAt: new Date("2026-09-25T10:00:00Z") }),
    );

    await expect(
      confirmPendingBooking(BigInt(101), { status: "confirmed", paymentMethod: "cash" }, BigInt(3)),
    ).rejects.toMatchObject({ status: 409 });
    expect(txBooking.updateMany).not.toHaveBeenCalled();
  });

  it("404s a booking that doesn't exist", async () => {
    txBooking.findUnique.mockResolvedValue(null);

    await expect(
      confirmPendingBooking(BigInt(101), { status: "confirmed", paymentMethod: "cash" }, BigInt(3)),
    ).rejects.toMatchObject({ status: 404 });
  });
});

/* Cancelling a staff "Pay later" booking frees its court (2026-09-25). The
 * claim still refuses everything else — above all a Mini App booking waiting
 * for ABA, whose hold belongs to its payment. No automatic refund on a staff
 * cancel, as before. */
describe("cancelBooking — staff pending bookings", () => {
  beforeEach(() => {
    resetMocks();
    txBooking.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(101),
      customerId: BigInt(7),
      total: 24,
      customer: { id: BigInt(7), creditBalance: 0 },
      court: { branch: {} },
      bookingSlots: [],
    });
  });

  it("claims a confirmed booking or a staff pending one — nothing else", async () => {
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    await cancelBooking(BigInt(101), BigInt(3), { allowStaffPending: true });

    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: {
        id: BigInt(101),
        OR: [
          { status: "confirmed" },
          { status: "pending", createdBy: { not: null }, holdExpiresAt: null },
        ],
      },
      data: { status: "cancelled", updatedBy: BigInt(3) },
    });
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: BigInt(101) } });
  });

  /* Opt-in, so the Mini App's self-service cancel (cancelCustomerBooking)
   * can't cancel a phone booking staff made for the customer. */
  it("still claims only confirmed bookings unless staff pending is allowed", async () => {
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    await cancelBooking(BigInt(101), null, { refundCreditToCustomer: true });

    expect(txBooking.updateMany.mock.calls[0][0].where).toEqual({ id: BigInt(101), status: "confirmed" });
  });

  it("says so when there's nothing it may cancel", async () => {
    txBooking.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      cancelBooking(BigInt(101), BigInt(3), { allowStaffPending: true }),
    ).rejects.toMatchObject({
      status: 409,
      message: "Only a confirmed or pay-later booking can be cancelled this way.",
    });
  });
});

/* Mark as Paid with a promo code and/or credit (2026-09-25). Same coupon
 * rules as New Booking (re-judged under the coupon's row lock), and the same
 * credit rules (resolveCreditSpend against the balance read in the
 * transaction). Every refusal comes after the claim, so it rolls the whole
 * confirmation back. */
describe("confirmPendingBooking — promo and credit", () => {
  beforeEach(() => {
    resetMocks();
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txBooking.findUnique.mockResolvedValue(pending());
    txBooking.findUniqueOrThrow.mockResolvedValue(pending({ status: "confirmed" }));
  });

  function pending(over: Record<string, unknown> = {}) {
    return {
      id: BigInt(101),
      status: "pending",
      createdBy: BigInt(3),
      holdExpiresAt: null,
      branchId: BigInt(2),
      subTotal: 24,
      discountTotal: 0,
      total: 24,
      couponId: null,
      customerId: BigInt(7),
      customer: { uuid: "cust-7", creditBalance: 40 },
      paymentMethodId: null,
      paymentAllocations: [],
      ...over,
    };
  }

  function confirm(over: Record<string, unknown> = {}) {
    return confirmPendingBooking(
      BigInt(101),
      { status: "confirmed", ...over } as Parameters<typeof confirmPendingBooking>[1],
      BigInt(3),
    );
  }

  it("applies a promo code: new total, a redemption, then the rest on the chosen method", async () => {
    couponsMocks.findCouponByCode.mockResolvedValue({ id: BigInt(60) });
    couponsMocks.lockAndCountCouponUses.mockResolvedValue({ totalUses: 0, customerUses: 0 });
    couponsMocks.applyCoupon.mockReturnValue({ ok: true, couponId: BigInt(60), discount: 4.8 });

    await confirm({ redeemCode: "WEEKEND20", paymentMethod: "cash" });

    expect(couponsMocks.applyCoupon).toHaveBeenCalledWith(
      { id: BigInt(60) },
      expect.objectContaining({ branchId: BigInt(2), subTotal: 24 }),
    );
    expect(txBooking.update).toHaveBeenCalledWith({
      where: { id: BigInt(101) },
      data: { couponId: BigInt(60), discountTotal: 4.8, total: 19.2 },
    });
    expect(txCouponRedemption.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ couponId: BigInt(60), bookingId: BigInt(101), discountAmount: 4.8 }),
    });
    expect(txBooking.update).toHaveBeenCalledWith({
      where: { id: BigInt(101) },
      data: { paymentMethodId: BigInt(910) },
    });
  });

  it("refuses a second promo code on a booking that already has one", async () => {
    couponsMocks.findCouponByCode.mockResolvedValue({ id: BigInt(60) });
    txBooking.findUniqueOrThrow.mockResolvedValue(pending({ status: "confirmed", couponId: BigInt(55) }));

    await expect(confirm({ redeemCode: "WEEKEND20", paymentMethod: "cash" })).rejects.toMatchObject({
      status: 422,
      message: "This booking already has a promo code.",
    });
  });

  it("refuses an unknown code before touching the booking", async () => {
    couponsMocks.findCouponByCode.mockResolvedValue(null);

    await expect(confirm({ redeemCode: "NOPE", paymentMethod: "cash" })).rejects.toMatchObject({ status: 422 });
    expect(txBooking.updateMany).not.toHaveBeenCalled();
  });

  it("pays it all with credit — no counter method needed, no allocations", async () => {
    await confirm({ useCredit: true });

    expect(debitMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      24,
      expect.objectContaining({ action: "Booking payment", bookingId: BigInt(101) }),
    );
    expect(txBooking.update).toHaveBeenCalledWith({
      where: { id: BigInt(101) },
      data: { paymentMethodId: BigInt(900) },
    });
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("pays part with credit and the rest on the counter method, recording both", async () => {
    await confirm({ useCredit: true, creditAmount: 10, paymentMethod: "cash" });

    expect(debitMock).toHaveBeenCalledWith(expect.anything(), BigInt(7), 10, expect.anything());
    const rows = txBookingPaymentAllocation.create.mock.calls.map((c) => c[0].data);
    expect(rows).toEqual([
      expect.objectContaining({ paymentMethodId: BigInt(900), amount: 10, status: "confirmed" }),
      expect.objectContaining({ paymentMethodId: BigInt(910), amount: 14, status: "confirmed" }),
    ]);
  });

  it("adds more credit on top of credit spent when the booking was made", async () => {
    txBooking.findUniqueOrThrow.mockResolvedValue(
      pending({
        status: "confirmed",
        paymentMethodId: BigInt(900),
        paymentAllocations: [{ status: "confirmed", amount: 15, paymentMethod: { code: "credits" } }],
      }),
    );

    await confirm({ useCredit: true, creditAmount: 5, paymentMethod: "khqr" });

    expect(debitMock).toHaveBeenCalledWith(expect.anything(), BigInt(7), 5, expect.anything());
    const rows = txBookingPaymentAllocation.create.mock.calls.map((c) => c[0].data);
    expect(rows).toEqual([
      expect.objectContaining({ paymentMethodId: BigInt(900), amount: 5 }),
      expect.objectContaining({ paymentMethodId: BigInt(911), amount: 4 }),
    ]);
  });

  it("refuses credit for the shared walk-in placeholder customer", async () => {
    txBooking.findUniqueOrThrow.mockResolvedValue(
      pending({ status: "confirmed", customer: { uuid: WALKIN_CUSTOMER_UUID, creditBalance: 0 } }),
    );

    await expect(confirm({ useCredit: true, paymentMethod: "cash" })).rejects.toMatchObject({ status: 422 });
    expect(debitMock).not.toHaveBeenCalled();
  });

  it("refuses when something is still due and no method was chosen", async () => {
    await expect(confirm({ useCredit: true, creditAmount: 10 })).rejects.toMatchObject({
      status: 422,
      message: "Choose how the rest was paid.",
    });
  });
});

/* Review fixes (2026-09-25) for promo + credit in Mark as Paid. */
describe("confirmPendingBooking — review fixes", () => {
  beforeEach(() => {
    resetMocks();
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txBooking.findUnique.mockResolvedValue({
      status: "pending", createdBy: BigInt(3), holdExpiresAt: null,
    });
  });

  function claimed(over: Record<string, unknown> = {}) {
    return {
      branchId: BigInt(2), subTotal: 24, total: 24, couponId: null, customerId: BigInt(7),
      customer: { uuid: "cust-7", creditBalance: 40 }, paymentAllocations: [], ...over,
    };
  }

  it("answers 402, not a crash, when the balance was spent elsewhere meanwhile", async () => {
    txBooking.findUniqueOrThrow.mockResolvedValue(claimed());
    debitMock.mockRejectedValue(new InsufficientCreditError());

    await expect(
      confirmPendingBooking(BigInt(101), { status: "confirmed", useCredit: true }, BigInt(3)),
    ).rejects.toMatchObject({ status: 402, message: "Insufficient credit balance." });
  });

  it("refuses a promo that would bring the total below credit already paid", async () => {
    couponsMocks.findCouponByCode.mockResolvedValue({ id: BigInt(60) });
    couponsMocks.lockAndCountCouponUses.mockResolvedValue({ totalUses: 0, customerUses: 0 });
    couponsMocks.applyCoupon.mockReturnValue({ ok: true, couponId: BigInt(60), discount: 10 });
    txBooking.findUniqueOrThrow.mockResolvedValue(
      claimed({
        subTotal: 20,
        total: 20,
        paymentAllocations: [{ status: "confirmed", amount: 15, paymentMethod: { code: "credits" } }],
      }),
    );

    await expect(
      confirmPendingBooking(BigInt(101), { status: "confirmed", redeemCode: "TENOFF" }, BigInt(3)),
    ).rejects.toMatchObject({
      status: 422,
      message: "This promo would bring the total below the credit already paid.",
    });
  });

  it("runs with the booking transaction's longer timeout", async () => {
    txBooking.findUniqueOrThrow.mockResolvedValue(claimed());

    await confirmPendingBooking(BigInt(101), { status: "confirmed", paymentMethod: "cash" }, BigInt(3));

    expect(transactionMock).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ timeout: 15_000 }),
    );
  });
});

/* A booking paid with credit twice (credit at creation + more at Mark as
 * Paid) has two ledger debits; a refunding cancel must return both. */
describe("cancelBooking — refunds every credit debit", () => {
  beforeEach(resetMocks);

  it("refunds the sum of all the booking's credit debits, capped at the total", async () => {
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txCreditHistoryLog.findMany.mockResolvedValue([{ amount: -15 }, { amount: -5 }]);
    txPayment.findFirst.mockResolvedValue(null);
    txBooking.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(101), customerId: BigInt(7), total: 24,
      customer: { id: BigInt(7), creditBalance: 0 }, court: { branch: {} }, bookingSlots: [],
    });
    refundMock.mockResolvedValue({ balanceAfter: 20 });

    const result = await cancelBooking(BigInt(101), null, { refundCreditToCustomer: true });

    expect(txCreditHistoryLog.findMany).toHaveBeenCalledWith({
      where: { bookingId: BigInt(101), amount: { lt: 0 } },
    });
    expect(result.refunded).toBe(20);
  });
});
