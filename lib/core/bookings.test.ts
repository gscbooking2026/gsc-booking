import { beforeEach, describe, expect, it, vi } from "vitest";
import { hhmmToDate } from "@/lib/time";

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
  bookingFindManyMock,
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
  // listCustomerBookingsInScope's two reads: the light scan, then the page.
  const bookingFindManyMock = vi.fn();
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
  const txBookingPaymentAllocation = { create: vi.fn(), findMany: vi.fn() };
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
    bookingFindManyMock,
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
    booking: {
      findFirst: bookingFindFirstMock,
      findMany: bookingFindManyMock,
      findUnique: bookingFindUniqueMock,
    },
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
  isUnpaidBooking,
  confirmPendingBooking,
  getCancelRefundPreview,
  listCustomerBookingsInScope,
  bookingChainIds,
} = await import("./bookings");
const { InsufficientCreditError } = await import("./customers");
const { WALKIN_CUSTOMER_UUID } = await import("@/lib/walkin");

// The booking under edit, answered for a lookup by id only: updateBooking also
// asks whether a replacement points back at it (lookup by modifiedFromId), and
// that answer must stay "none" unless a test says otherwise (2026-10-16).
function mockExistingBooking(row: unknown) {
  bookingFindUniqueMock.mockImplementation(({ where }: { where: { modifiedFromId?: bigint } }) =>
    Promise.resolve(where.modifiedFromId !== undefined ? null : row),
  );
}

// Allocation rows, answered like the DB would: a query filtered on a payment
// method code (the carried-money lookup) only sees rows of that method.
function mockAllocations(rows: { amount: number; paymentMethod: { code: string } }[]) {
  txBookingPaymentAllocation.findMany.mockImplementation(
    ({ where }: { where: { paymentMethod?: { code?: string } } }) =>
      Promise.resolve(
        where.paymentMethod?.code
          ? rows.filter((r) => r.paymentMethod.code === where.paymentMethod?.code)
          : rows,
      ),
  );
}

function resetMocks() {
  vi.clearAllMocks();
  mockAllocations([]);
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
  mockExistingBooking({
    id: BigInt(101),
    status: "paid",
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

  it("writes status paid with no hold, and debits credit inside the transaction", async () => {
    await createCustomerBooking(INPUT, BigInt(7));

    expect(txBooking.create).toHaveBeenCalledTimes(1);
    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("paid");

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
    expect(data.status).toBe("paid");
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

  // The hold is the booking's age (createdAt), not a stored expiry — see
  // BOOKING_HOLD_MINUTES and expireStaleBookingHolds.
  it("writes status pending and does not debit credit", async () => {
    await createCustomerBooking(INPUT, BigInt(7), { paymentMethod: "aba" });

    expect(txBooking.create).toHaveBeenCalledTimes(1);
    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("pending");
    expect(data).not.toHaveProperty("holdExpiresAt");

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

  it("records khqr when the balance falls short of the total", async () => {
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
   * decides — not the one the customer was shown on the payment step.
   * Credit is all-or-nothing (client rule, 2026-10-02): a balance short of
   * the total is left alone and the bank takes all of it. */
  it("leaves a short balance untouched and bills the whole total to the bank", async () => {
    // customer balance 15, booking total 24
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    const booking = await createCustomerBooking(selection(), BigInt(7), {
      paymentMethod: "aba",
    });

    expect(booking.creditApplied).toBe(0);
    expect(booking.bankDue).toBe(24);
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
    // Anchor: "no debit" only proves something if the booking actually took
    // the ABA hold path.
    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("pending");
  });

  it("never splits a Mini App booking — no allocations when the balance falls short", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    await createCustomerBooking(selection(), BigInt(7), { paymentMethod: "aba" });

    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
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
    expect(data.status).toBe("paid");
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
    expect(data.status).toBe("paid");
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
      expect.objectContaining({ action: "Cancel booking refund by Customer (Mini App)", bookingId: BigInt(101) }),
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
      expect.objectContaining({ action: "Cancel booking refund by Customer (Mini App)", bookingId: BigInt(101) }),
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
        modification: { status: "paid" },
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

  it("applies no credit when the balance falls short of the total", async () => {
    // A $24 court fee (rate 48/hr, one half-hour block billed at half that)
    // against a $15 balance: all-or-nothing, so the quote shows the whole
    // $24 going to the bank and the credit untouched.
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
    expect(quote.creditApplied).toBe(0);
    expect(quote.bankDue).toBe(24);
  });

  it("computes the split against the discounted total, not the subtotal, when a coupon is applied", async () => {
    // subTotal $24 (same rate 48/hr as above), a $9 coupon discount brings
    // total to $15, and a $20 balance sits BETWEEN the two: the voucher is
    // what lets the balance cover it. Judged against subTotal (24) by
    // mistake, the $20 would fall short and the bank would take everything.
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

  /* All-or-nothing at the counter too (client, 2026-10-02): a balance short
   * of the total is refused, never split with cash/KHQR. Staff turn credit
   * off and take the full amount. */
  it("refuses a short balance with a 422 and debits nothing", async () => {
    // balance 15, total 24
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    await expect(
      createWalkInBooking(walkIn({ remainderPaymentMethod: "cash" }), BigInt(3), {
        counterSplitWithCredit: true,
      }),
    ).rejects.toMatchObject({ status: 422, message: expect.stringContaining("Not enough credit") });
    expect(debitMock).not.toHaveBeenCalled();
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("confirms the booking rather than holding a court for a payment already taken", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 40 });

    await createWalkInBooking(walkIn(), BigInt(3), {
      counterSplitWithCredit: true,
    });

    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("paid");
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

/* Editing a paid booking into a pricier one can take the extra from the
 * customer's credit (2026-10-03). The server prices the extra itself — the new
 * total less what was already paid — and records it the way Mark as Paid does. */
describe("updateBooking — paying a price change with credit", () => {
  const CASH = BigInt(3);
  const CREDITS = BigInt(9);
  const PAID_BEFORE = 5;

  beforeEach(() => {
    resetMocks();
    mockExistingBooking({
      id: BigInt(101),
      status: "paid",
      discountTotal: 0,
      total: PAID_BEFORE,
      paymentMethodId: CASH,
      couponId: null,
    });
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), uuid: "real-customer" });
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txPaymentMethod.findUniqueOrThrow.mockResolvedValue({ id: CREDITS });
    mockAllocations([]);
    paymentMethodDb.findUnique.mockResolvedValue({ id: CASH });
  });

  const edit = (over: Record<string, unknown> = {}) =>
    updateBooking(
      BigInt(101),
      {
        ...INPUT,
        customerId: "7",
        internalNote: null,
        paymentMethod: "cash" as const,
        payExtraWithCredit: true,
        ...over,
      },
      BigInt(3),
    );

  it("debits exactly the extra, tied to the booking", async () => {
    await edit();
    const newTotal = Number(txBooking.update.mock.calls.at(-1)![0].data.total);
    expect(newTotal).toBeGreaterThan(PAID_BEFORE);
    expect(debitMock).toHaveBeenCalledWith(expect.anything(), BigInt(7), newTotal - PAID_BEFORE, {
      action: "Booking change payment",
      bookingId: BigInt(101),
    });
  });

  it("records the split: what was paid in cash, then the extra in credit", async () => {
    await edit();
    const rows = txBookingPaymentAllocation.create.mock.calls.map((c) => c[0].data);
    expect(rows).toEqual([
      expect.objectContaining({ paymentMethodId: CASH, amount: PAID_BEFORE, status: "confirmed" }),
      expect.objectContaining({ paymentMethodId: CREDITS, status: "confirmed" }),
    ]);
    expect(txBooking.update).toHaveBeenCalledWith({
      where: { id: BigInt(101) },
      data: { paymentMethodId: CREDITS },
    });
    // The main rebuild must not write the cash method back over credits.
    expect(txBooking.update.mock.calls.at(-1)![0].data.paymentMethodId).toBeUndefined();
  });

  it("keeps a credit-only booking single-method — no allocations", async () => {
    mockExistingBooking({
      id: BigInt(101), status: "paid", discountTotal: 0, total: PAID_BEFORE, paymentMethodId: CREDITS, couponId: null,
    });
    paymentMethodDb.findUnique.mockResolvedValue({ id: CREDITS });
    await edit({ paymentMethod: "credits" as const });
    expect(debitMock).toHaveBeenCalled();
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("refuses when the change didn't make the booking pricier", async () => {
    mockExistingBooking({
      id: BigInt(101), status: "paid", discountTotal: 0, total: 999, paymentMethodId: CASH, couponId: null,
    });
    await expect(edit()).rejects.toMatchObject({ status: 422 });
    expect(debitMock).not.toHaveBeenCalled();
  });

  it("refuses the General walk-in customer", async () => {
    const { WALKIN_CUSTOMER_UUID } = await import("@/lib/walkin");
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(1), uuid: WALKIN_CUSTOMER_UUID });
    await expect(edit()).rejects.toMatchObject({ status: 422 });
    expect(debitMock).not.toHaveBeenCalled();
  });

  it("refuses an unpaid booking — Pay now is how that one gets paid", async () => {
    mockExistingBooking({
      id: BigInt(101), status: "unpaid", discountTotal: 0, total: PAID_BEFORE, paymentMethodId: null, couponId: null,
    });
    await expect(edit()).rejects.toMatchObject({ status: 422 });
    expect(debitMock).not.toHaveBeenCalled();
  });

  it("refuses when another save changed the total first", async () => {
    txBooking.updateMany.mockResolvedValue({ count: 0 });
    await expect(edit()).rejects.toMatchObject({ status: 409 });
    expect(debitMock).not.toHaveBeenCalled();
  });

  it("turns a balance spent elsewhere into a 402, not a crash", async () => {
    const { InsufficientCreditError } = await import("@/lib/core/customers");
    debitMock.mockRejectedValue(new InsufficientCreditError());
    await expect(edit()).rejects.toMatchObject({ status: 402 });
  });

  it("charges nothing when credit isn't asked for", async () => {
    await edit({ payExtraWithCredit: false });
    expect(debitMock).not.toHaveBeenCalled();
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });
});

/* A paid booking with no code can get one on edit (2026-10-03): same coupon
 * rules as New Booking, judged under the coupon's lock, one code per booking. */
describe("updateBooking — adding a promo code on edit", () => {
  const COUPON = { id: BigInt(77), redeemCode: "WELCOME10" };

  beforeEach(() => {
    resetMocks();
    mockExistingBooking({
      id: BigInt(101),
      status: "paid",
      discountTotal: 0,
      total: 20,
      paymentMethodId: BigInt(3),
      couponId: null,
    });
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), uuid: "real-customer" });
    couponsMocks.findCouponByCode.mockResolvedValue(COUPON);
    couponsMocks.lockAndCountCouponUses.mockResolvedValue({ usesAllTime: 0, usesByCustomer: 0 });
    couponsMocks.applyCoupon.mockReturnValue({ ok: true, couponId: COUPON.id, discount: 4 });
  });

  const edit = (over: Record<string, unknown> = {}) =>
    updateBooking(
      BigInt(101),
      { ...INPUT, customerId: "7", internalNote: null, redeemCode: "WELCOME10", ...over },
      BigInt(3),
    );

  it("discounts the total and records the coupon use", async () => {
    await edit();
    const data = txBooking.update.mock.calls.at(-1)![0].data;
    expect(data.couponId).toBe(COUPON.id);
    expect(data.discountTotal).toBe(4);
    expect(Number(data.total)).toBe(Number(data.subTotal) - 4);
    expect(couponsMocks.lockAndCountCouponUses).toHaveBeenCalledWith(expect.anything(), COUPON.id, BigInt(7));
    expect(txCouponRedemption.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ couponId: COUPON.id, bookingId: BigInt(101), discountAmount: 4, isActive: true }),
    });
    // Cheaper is shown, never refunded by the save.
    expect(refundMock).not.toHaveBeenCalled();
  });

  const WITH_OLD_CODE = {
    id: BigInt(101), status: "paid", discountTotal: 2, total: 18, paymentMethodId: BigInt(3), couponId: BigInt(5),
  };

  it("replaces an existing code: hands the old use back first, then records the new one", async () => {
    mockExistingBooking(WITH_OLD_CODE);
    await edit();
    const deactivate = txCouponRedemption.updateMany.mock.invocationCallOrder[0];
    const lock = couponsMocks.lockAndCountCouponUses.mock.invocationCallOrder[0];
    expect(txCouponRedemption.updateMany).toHaveBeenCalledWith({
      where: { bookingId: BigInt(101), isActive: true },
      data: { isActive: false },
    });
    // Deactivated before the new code's limits are counted.
    expect(deactivate).toBeLessThan(lock);
    expect(txCouponRedemption.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ couponId: COUPON.id, discountAmount: 4 }),
    });
    const data = txBooking.update.mock.calls.at(-1)![0].data;
    expect(data.couponId).toBe(COUPON.id);
    expect(data.discountTotal).toBe(4);
  });

  it("removes the code: no discount, its use handed back", async () => {
    mockExistingBooking(WITH_OLD_CODE);
    await edit({ redeemCode: null, clearCoupon: true });
    expect(txCouponRedemption.updateMany).toHaveBeenCalledWith({
      where: { bookingId: BigInt(101), isActive: true },
      data: { isActive: false },
    });
    expect(txCouponRedemption.create).not.toHaveBeenCalled();
    const data = txBooking.update.mock.calls.at(-1)![0].data;
    expect(data.couponId).toBeNull();
    expect(data.discountTotal).toBe(0);
    expect(Number(data.total)).toBe(Number(data.subTotal));
  });

  it("changes nothing when the same code is sent again", async () => {
    mockExistingBooking({ ...WITH_OLD_CODE, couponId: COUPON.id });
    await edit();
    expect(couponsMocks.lockAndCountCouponUses).not.toHaveBeenCalled();
    expect(txCouponRedemption.create).not.toHaveBeenCalled();
    expect(txBooking.update.mock.calls.at(-1)![0].data.discountTotal).toBe(2);
  });

  it("refuses to change the code of a booking that isn't paid", async () => {
    mockExistingBooking({ ...WITH_OLD_CODE, status: "unpaid" });
    await expect(edit({ redeemCode: null, clearCoupon: true })).rejects.toMatchObject({ status: 422 });
  });

  it("refuses a code the coupon rules turn down, with their reason", async () => {
    couponsMocks.applyCoupon.mockReturnValue({ ok: false, reason: "This code has expired." });
    await expect(edit()).rejects.toMatchObject({ status: 422, message: "This code has expired." });
  });

  it("refuses an unknown code", async () => {
    couponsMocks.findCouponByCode.mockResolvedValue(null);
    await expect(edit()).rejects.toMatchObject({ status: 422 });
  });

  it("leaves the discount alone when no code is sent", async () => {
    await edit({ redeemCode: null });
    expect(couponsMocks.findCouponByCode).not.toHaveBeenCalled();
    expect(txCouponRedemption.create).not.toHaveBeenCalled();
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

  it("applies no credit when the balance falls short of the total", async () => {
    customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 10 });

    const quote = await quoteWalkInBooking({
      ...INPUT,
      customerId: "7",
      internalNote: null,
    });

    expect(quote.creditApplied).toBe(0);
    expect(quote.bankDue).toBe(24);
  });

  it("judges credit against the discounted total, not the subtotal, when a code applies", async () => {
    // $22 is short of the $24 subtotal but covers the $20 after the code.
    customerDb.findUniqueOrThrow.mockResolvedValue({ creditBalance: 22 });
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
    expect(quote.creditApplied).toBe(20);
    expect(quote.bankDue).toBe(0);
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

  // Credit is all-or-nothing (2026-10-02): any amount other than the full
  // total is a split, and refused — even one the balance could afford.
  it.each([10, 25, 0])("refuses %s with a 422 and debits nothing", async (amount) => {
    await expect(
      createWalkInBooking(
        walkIn({ creditAmount: amount, remainderPaymentMethod: "cash" }),
        BigInt(3),
        { counterSplitWithCredit: true },
      ),
    ).rejects.toMatchObject({ status: 422, message: "Credit pays the whole booking or none of it." });
    expect(debitMock).not.toHaveBeenCalled();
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

/* Phone bookings: staff save a booking as "Pay later" — since 2026-10-01 it is
 * `unpaid`, its own status, so `pending` only ever means a Mini App booking
 * waiting for ABA. Only an unpaid booking may be confirmed or cancelled by
 * hand. */
describe("isUnpaidBooking", () => {
  it("is an unpaid booking", () => {
    expect(isUnpaidBooking({ status: "unpaid" })).toBe(true);
  });

  it("is never a Mini App booking waiting for ABA, or any other status", () => {
    expect(isUnpaidBooking({ status: "pending" })).toBe(false);
    expect(isUnpaidBooking({ status: "paid" })).toBe(false);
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

  it("saves a phone booking as unpaid with no hold expiry, no method and nothing charged", async () => {
    await createWalkInBooking(walkIn({ paymentMethod: "pay_later" }), BigInt(3), {
      payLater: true,
    });

    const data = txBooking.create.mock.calls[0][0].data;
    expect(data.status).toBe("unpaid");
    expect(data.paymentMethodId).toBeNull();
    expect(debitMock).not.toHaveBeenCalled();
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("refuses a short balance rather than leaving the rest unpaid", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 15 });

    await expect(
      createWalkInBooking(
        walkIn({ paymentMethod: "credits", remainderPaymentMethod: "pay_later" }),
        BigInt(3),
        { counterSplitWithCredit: true, payLater: true },
      ),
    ).rejects.toMatchObject({ status: 422 });
    expect(debitMock).not.toHaveBeenCalled();
  });

  it("confirms straight away when the credit covers the whole booking", async () => {
    txCustomer.findUniqueOrThrow.mockResolvedValue({ id: BigInt(7), creditBalance: 40 });

    await createWalkInBooking(
      walkIn({ paymentMethod: "credits", remainderPaymentMethod: "pay_later" }),
      BigInt(3),
      { counterSplitWithCredit: true, payLater: true },
    );

    expect(txBooking.create.mock.calls[0][0].data.status).toBe("paid");
  });

  it("leaves an ordinary cash walk-in paid", async () => {
    await createWalkInBooking(walkIn({ paymentMethod: "cash" }), BigInt(3));

    expect(txBooking.create.mock.calls[0][0].data.status).toBe("paid");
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
    txBooking.findUniqueOrThrow.mockResolvedValue(pending({ status: "paid" }));
  });

  function pending(over: Record<string, unknown> = {}) {
    return {
      id: BigInt(101),
      status: "unpaid",
      createdBy: BigInt(3),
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
      { status: "paid", paymentMethod: "cash", paymentReference: "TX-1" },
      BigInt(3),
    );

    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(101), status: "unpaid" },
      data: expect.objectContaining({
        status: "paid",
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

    await confirmPendingBooking(BigInt(101), { status: "paid", paymentMethod: "khqr" }, BigInt(3));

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
        status: "paid",
        paymentMethodId: BigInt(900),
        paymentAllocations: [
          { status: "confirmed", amount: 15, paymentMethod: { code: "credits" } },
        ],
      }),
    );

    await confirmPendingBooking(BigInt(101), { status: "paid", paymentMethod: "khqr" }, BigInt(3));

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
        status: "paid",
        total: 30,
        paymentMethodId: BigInt(900),
        paymentAllocations: [{ status: "confirmed", amount: 15, paymentMethod: { code: "credits" } }],
      });
    });

    await confirmPendingBooking(BigInt(101), { status: "paid", paymentMethod: "cash" }, BigInt(3));

    expect(calls.indexOf("claim")).toBeLessThan(calls.indexOf("read-after-claim"));
    expect(txBookingPaymentAllocation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ paymentMethodId: BigInt(910), amount: 15, status: "confirmed" }),
    });
  });

  it("409s when another staff member already confirmed or cancelled it", async () => {
    txBooking.findUnique.mockResolvedValue(pending());
    txBooking.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      confirmPendingBooking(BigInt(101), { status: "paid", paymentMethod: "cash" }, BigInt(3)),
    ).rejects.toMatchObject({ status: 409 });
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("refuses a Mini App booking waiting for ABA", async () => {
    txBooking.findUnique.mockResolvedValue(
      pending({
        status: "pending",
        createdBy: null,
      }),
    );

    await expect(
      confirmPendingBooking(BigInt(101), { status: "paid", paymentMethod: "cash" }, BigInt(3)),
    ).rejects.toMatchObject({ status: 409 });
    expect(txBooking.updateMany).not.toHaveBeenCalled();
  });

  it("404s a booking that doesn't exist", async () => {
    txBooking.findUnique.mockResolvedValue(null);

    await expect(
      confirmPendingBooking(BigInt(101), { status: "paid", paymentMethod: "cash" }, BigInt(3)),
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

  it("claims a confirmed booking or an unpaid one — nothing else", async () => {
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    await cancelBooking(BigInt(101), BigInt(3), { allowStaffPending: true });

    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: {
        id: BigInt(101),
        status: { in: ["paid", "unpaid"] },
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

    expect(txBooking.updateMany.mock.calls[0][0].where).toEqual({ id: BigInt(101), status: "paid" });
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
 * all-or-nothing credit rule (counterCreditSpend against the balance read in
 * the transaction). Every refusal comes after the claim, so it rolls the whole
 * confirmation back. */
describe("confirmPendingBooking — promo and credit", () => {
  beforeEach(() => {
    resetMocks();
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txBooking.findUnique.mockResolvedValue(pending());
    txBooking.findUniqueOrThrow.mockResolvedValue(pending({ status: "paid" }));
  });

  function pending(over: Record<string, unknown> = {}) {
    return {
      id: BigInt(101),
      status: "unpaid",
      createdBy: BigInt(3),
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
      { status: "paid", ...over } as Parameters<typeof confirmPendingBooking>[1],
      BigInt(3),
    );
  }

  it("applies a promo code: new total, a redemption, then the rest on the chosen method", async () => {
    couponsMocks.findCouponByCode.mockResolvedValue({ id: BigInt(60) });
    couponsMocks.lockAndCountCouponUses.mockResolvedValue({ usesAllTime: 0, usesByCustomer: 0 });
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
    txBooking.findUniqueOrThrow.mockResolvedValue(pending({ status: "paid", couponId: BigInt(55) }));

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

  // All-or-nothing (2026-10-02): a balance short of what's due is refused,
  // not spent with the rest on the counter method.
  it("refuses a short balance with a 422 and debits nothing", async () => {
    txBooking.findUniqueOrThrow.mockResolvedValue(
      pending({ status: "paid", customer: { uuid: "cust-7", creditBalance: 10 } }),
    );

    await expect(confirm({ useCredit: true, paymentMethod: "cash" })).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining("Not enough credit"),
    });
    expect(debitMock).not.toHaveBeenCalled();
    expect(txBookingPaymentAllocation.create).not.toHaveBeenCalled();
  });

  it("refuses a partial credit amount", async () => {
    await expect(
      confirm({ useCredit: true, creditAmount: 10, paymentMethod: "cash" }),
    ).rejects.toMatchObject({ status: 422, message: "Credit pays the whole booking or none of it." });
    expect(debitMock).not.toHaveBeenCalled();
  });

  /* A booking saved before 2026-10-02 may already carry part-credit. Credit
   * now still has to cover everything that is left. */
  it("pays the rest of an older part-credit booking with credit", async () => {
    txBooking.findUniqueOrThrow.mockResolvedValue(
      pending({
        status: "paid",
        paymentMethodId: BigInt(900),
        paymentAllocations: [{ status: "confirmed", amount: 15, paymentMethod: { code: "credits" } }],
      }),
    );

    await confirm({ useCredit: true });

    expect(debitMock).toHaveBeenCalledWith(expect.anything(), BigInt(7), 9, expect.anything());
    const rows = txBookingPaymentAllocation.create.mock.calls.map((c) => c[0].data);
    expect(rows).toEqual([expect.objectContaining({ paymentMethodId: BigInt(900), amount: 9 })]);
  });

  it("refuses credit for the shared walk-in placeholder customer", async () => {
    txBooking.findUniqueOrThrow.mockResolvedValue(
      pending({ status: "paid", customer: { uuid: WALKIN_CUSTOMER_UUID, creditBalance: 0 } }),
    );

    await expect(confirm({ useCredit: true, paymentMethod: "cash" })).rejects.toMatchObject({ status: 422 });
    expect(debitMock).not.toHaveBeenCalled();
  });

  it("refuses when something is still due and no method was chosen", async () => {
    await expect(confirm({})).rejects.toMatchObject({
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
      status: "unpaid", createdBy: BigInt(3),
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
      confirmPendingBooking(BigInt(101), { status: "paid", useCredit: true }, BigInt(3)),
    ).rejects.toMatchObject({ status: 402, message: "Insufficient credit balance." });
  });

  it("refuses a promo that would bring the total below credit already paid", async () => {
    couponsMocks.findCouponByCode.mockResolvedValue({ id: BigInt(60) });
    couponsMocks.lockAndCountCouponUses.mockResolvedValue({ usesAllTime: 0, usesByCustomer: 0 });
    couponsMocks.applyCoupon.mockReturnValue({ ok: true, couponId: BigInt(60), discount: 10 });
    txBooking.findUniqueOrThrow.mockResolvedValue(
      claimed({
        subTotal: 20,
        total: 20,
        paymentAllocations: [{ status: "confirmed", amount: 15, paymentMethod: { code: "credits" } }],
      }),
    );

    await expect(
      confirmPendingBooking(BigInt(101), { status: "paid", redeemCode: "TENOFF" }, BigInt(3)),
    ).rejects.toMatchObject({
      status: 422,
      message: "This promo would bring the total below the credit already paid.",
    });
  });

  it("runs with the booking transaction's longer timeout", async () => {
    txBooking.findUniqueOrThrow.mockResolvedValue(claimed());

    await confirmPendingBooking(BigInt(101), { status: "paid", paymentMethod: "cash" }, BigInt(3));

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

// 2026-10-06: staff pick "Cancel, no refund" or "Cancel and refund". The
// dialog previews the refund; the walk-in placeholder can never be refunded.
describe("admin Cancel and refund", () => {
  beforeEach(resetMocks);

  const paidBooking = (customer: Record<string, unknown>) => ({
    id: BigInt(101), customerId: BigInt(7), total: 20, customer,
    court: { branch: {} }, bookingSlots: [],
  });

  it("refuses to refund the walk-in placeholder (and never writes a ledger row)", async () => {
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txBooking.findUniqueOrThrow.mockResolvedValue(
      paidBooking({ uuid: WALKIN_CUSTOMER_UUID, creditBalance: 0 }),
    );

    await expect(
      cancelBooking(BigInt(101), BigInt(3), { allowStaffPending: true, refundCreditToCustomer: true }),
    ).rejects.toThrow(/walk-in/i);
    expect(refundMock).not.toHaveBeenCalled();
  });

  it("previews the refund with the customer's credit before and after", async () => {
    txBooking.findUnique.mockResolvedValue({
      id: BigInt(101), total: 20,
      customer: { name: "Sok Dara", uuid: "c-7", creditBalance: 12 },
    });
    txCreditHistoryLog.findMany.mockResolvedValue([{ amount: -5 }]);
    txPayment.findFirst.mockResolvedValue({ amount: 15 });
    txPayment.findMany.mockResolvedValue([]);

    expect(await getCancelRefundPreview(BigInt(101))).toEqual({
      customerName: "Sok Dara",
      creditBalance: 12,
      refundAmount: 20,
      creditAfter: 32,
      blockedReason: null,
    });
  });

  it("blocks the refund when nothing was paid by credit or KHQR", async () => {
    txBooking.findUnique.mockResolvedValue({
      id: BigInt(101), total: 20,
      customer: { name: "Sok Dara", uuid: "c-7", creditBalance: 12 },
    });
    txCreditHistoryLog.findMany.mockResolvedValue([]);
    txPayment.findFirst.mockResolvedValue(null);
    txPayment.findMany.mockResolvedValue([]);

    const preview = await getCancelRefundPreview(BigInt(101));
    expect(preview.blockedReason).toBe("nothing_paid");
    expect(preview.creditAfter).toBe(12);
  });

  it("blocks the refund for the walk-in placeholder without reading payments", async () => {
    txBooking.findUnique.mockResolvedValue({
      id: BigInt(101), total: 20,
      customer: { name: "Walk-in", uuid: WALKIN_CUSTOMER_UUID, creditBalance: 0 },
    });

    const preview = await getCancelRefundPreview(BigInt(101));
    expect(preview.blockedReason).toBe("walk_in");
    expect(txPayment.findFirst).not.toHaveBeenCalled();
  });
});

// 2026-10-06: cash / KHQR taken at the desk refunds as credit too.
describe("cancel refund — staff counter payments", () => {
  beforeEach(resetMocks);

  const counterBooking = (over: Record<string, unknown> = {}) => ({
    id: BigInt(101), total: 12, source: "walk_in",
    paymentMethod: { code: "khqr" },
    customer: { name: "Chan Sopheak", uuid: "c-9", creditBalance: 13 },
    ...over,
  });

  it("refunds a single-method KHQR counter booking in full", async () => {
    txBooking.findUnique.mockResolvedValue(counterBooking());
    txCreditHistoryLog.findMany.mockResolvedValue([]);
    txPayment.findFirst.mockResolvedValue(null);
    txPayment.findMany.mockResolvedValue([]);
    mockAllocations([]);

    const preview = await getCancelRefundPreview(BigInt(101));
    expect(preview).toMatchObject({ refundAmount: 12, creditAfter: 25, blockedReason: null });
  });

  it("counts only the counter part of a split, plus the credit", async () => {
    txBooking.findUnique.mockResolvedValue(counterBooking({ total: 20, paymentMethod: { code: "credits" } }));
    txCreditHistoryLog.findMany.mockResolvedValue([{ amount: -8 }]);
    txPayment.findFirst.mockResolvedValue(null);
    txPayment.findMany.mockResolvedValue([]);
    mockAllocations([
      { amount: 8, paymentMethod: { code: "credits" } },
      { amount: 12, paymentMethod: { code: "cash" } },
    ]);

    expect((await getCancelRefundPreview(BigInt(101))).refundAmount).toBe(20);
  });

  it("doesn't read a Mini App booking's khqr method as counter money", async () => {
    txBooking.findUnique.mockResolvedValue(counterBooking({ source: "mini_app" }));
    txCreditHistoryLog.findMany.mockResolvedValue([]);
    txPayment.findFirst.mockResolvedValue(null);
    txPayment.findMany.mockResolvedValue([]);

    const preview = await getCancelRefundPreview(BigInt(101));
    expect(preview.blockedReason).toBe("nothing_paid");
  });

  it("refunds nothing on a Pay later booking (no method yet)", async () => {
    txBooking.findUnique.mockResolvedValue(counterBooking({ paymentMethod: null }));
    txCreditHistoryLog.findMany.mockResolvedValue([]);
    txPayment.findFirst.mockResolvedValue(null);
    txPayment.findMany.mockResolvedValue([]);
    mockAllocations([]);

    expect((await getCancelRefundPreview(BigInt(101))).refundAmount).toBe(0);
  });
});

describe("cancel refund — ledger names the staff member", () => {
  beforeEach(resetMocks);

  it("writes 'Cancel booking refund by <staff>' for an admin cancel", async () => {
    const txUser = { findUnique: vi.fn().mockResolvedValue({ name: "Admin" }) };
    transactionMock.mockImplementationOnce(async (cb: (tx: unknown) => unknown) =>
      cb({
        customer: txCustomer, booking: txBooking, couponRedemption: txCouponRedemption,
        payment: txPayment, bookingSlot: txBookingSlot, creditHistoryLog: txCreditHistoryLog,
        paymentMethod: txPaymentMethod, bookingPaymentAllocation: txBookingPaymentAllocation,
        user: txUser,
      }),
    );
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txCreditHistoryLog.findMany.mockResolvedValue([{ amount: -12 }]);
    txPayment.findFirst.mockResolvedValue(null);
    txPayment.findMany.mockResolvedValue([]);
    txBooking.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(101), customerId: BigInt(7), total: 12,
      customer: { id: BigInt(7), uuid: "c-7", creditBalance: 0 }, court: { branch: {} }, bookingSlots: [],
    });
    refundMock.mockResolvedValue({ balanceAfter: 12 });

    await cancelBooking(BigInt(101), BigInt(3), { allowStaffPending: true, refundCreditToCustomer: true });

    expect(txUser.findUnique).toHaveBeenCalledWith({ where: { id: BigInt(3) }, select: { name: true } });
    expect(refundMock).toHaveBeenCalledWith(expect.anything(), BigInt(7), 12, {
      action: "Cancel booking refund by Admin",
      bookingId: BigInt(101),
    });
  });

  it("writes 'by Customer (Mini App)' for a customer's own cancel", async () => {
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txCreditHistoryLog.findMany.mockResolvedValue([{ amount: -12 }]);
    txPayment.findFirst.mockResolvedValue(null);
    txPayment.findMany.mockResolvedValue([]);
    txBooking.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(101), customerId: BigInt(7), total: 12,
      customer: { id: BigInt(7), uuid: "c-7", creditBalance: 0 }, court: { branch: {} }, bookingSlots: [],
    });
    refundMock.mockResolvedValue({ balanceAfter: 12 });

    await cancelBooking(BigInt(101), null, { refundCreditToCustomer: true });

    expect(refundMock).toHaveBeenCalledWith(expect.anything(), BigInt(7), 12, {
      action: "Cancel booking refund by Customer (Mini App)",
      bookingId: BigInt(101),
    });
  });
});

describe("listCustomerBookingsInScope — My Bookings' Upcoming / Past tabs", () => {
  beforeEach(resetMocks);

  // Newest first, as the scan returns them. Dates far from "now" so the
  // test never depends on the hour it runs.
  const slot = (date: string, hhmm: string) => [
    { slotDate: new Date(`${date}T00:00:00.000Z`), hour: hhmmToDate(hhmm) },
  ];
  const ROWS = [
    { id: BigInt(6), status: "paid", bookingSlots: slot("2099-01-01", "18:00") }, // upcoming
    { id: BigInt(4), status: "paid", bookingSlots: slot("2020-01-01", "18:00") }, // past: played
    { id: BigInt(3), status: "paid", bookingSlots: [] }, // upcoming: no slots, as the screen treats it
    { id: BigInt(2), status: "paid", bookingSlots: slot("2020-01-02", "09:00") }, // past
  ];

  function idsAskedFor() {
    const where = bookingFindManyMock.mock.calls[1][0].where;
    return where.id.in.map(String);
  }

  it("pages Past — paid and already started — keeping the newest-first order", async () => {
    bookingFindManyMock.mockResolvedValueOnce(ROWS).mockResolvedValueOnce([]);

    const { total } = await listCustomerBookingsInScope(BigInt(7), "past", {
      skip: 1,
      take: 1,
    });

    expect(total).toBe(2);
    expect(idsAskedFor()).toEqual(["2"]);
    // Only the customer's own paid bookings are ever scanned (2026-10-21:
    // cancelled ones are no longer listed in either tab).
    expect(bookingFindManyMock.mock.calls[0][0].where).toEqual({
      customerId: BigInt(7),
      status: "paid",
    });
  });

  it("returns every Upcoming booking when no page is asked for", async () => {
    bookingFindManyMock.mockResolvedValueOnce(ROWS).mockResolvedValueOnce([]);

    const { total } = await listCustomerBookingsInScope(BigInt(7), "upcoming");

    expect(total).toBe(2);
    expect(idsAskedFor()).toEqual(["6", "3"]);
  });

  it("hands back each booking's change chain, oldest first, for the ticket's money", async () => {
    // 303 replaced 202, which replaced 101 (modify = new booking, 2026-10-16).
    bookingFindManyMock
      .mockResolvedValueOnce(ROWS)
      .mockResolvedValueOnce([
        { id: BigInt(303), modifiedFromId: BigInt(202) },
        { id: BigInt(4), modifiedFromId: null },
      ])
      .mockResolvedValueOnce([{ id: BigInt(202), modifiedFromId: BigInt(101) }])
      .mockResolvedValueOnce([{ id: BigInt(101), modifiedFromId: null }]);

    const { chains } = await listCustomerBookingsInScope(BigInt(7), "past", {
      skip: 0,
      take: 20,
    });

    expect(chains["303"].map((b) => String(b.id))).toEqual(["101", "202", "303"]);
    expect(chains["4"].map((b) => String(b.id))).toEqual(["4"]);
  });

  it("skips the detail read for a page past the end", async () => {
    bookingFindManyMock.mockResolvedValueOnce(ROWS);

    const { bookings, total } = await listCustomerBookingsInScope(BigInt(7), "past", {
      skip: 40,
      take: 20,
    });

    expect(bookings).toEqual([]);
    expect(total).toBe(2);
    expect(bookingFindManyMock).toHaveBeenCalledTimes(1);
  });
});

/* Modify = cancel + new booking (2026-10-16): a replacement reuses an old
 * number and can be the newest row, so the series is read off original
 * bookings only. */
describe("nextBookingNo — skips replacement bookings", () => {
  beforeEach(resetMocks);

  it("reads the latest number from bookings that aren't replacements", async () => {
    await createCustomerBooking(INPUT, BigInt(7));

    expect(bookingFindFirstMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { no: { startsWith: "GSC-" }, modifiedFromId: null },
      }),
    );
  });
});

/* A replaced booking can't be reopened from the drawer —
 * its replacement already holds the customer's session and money. */
describe("updateBooking — a replaced booking is refused", () => {
  beforeEach(resetMocks);

  it("refuses with 409 and touches nothing", async () => {
    bookingFindUniqueMock.mockImplementation(({ where }: { where: { id?: bigint; modifiedFromId?: bigint } }) =>
      Promise.resolve(
        where.modifiedFromId === BigInt(101)
          ? { id: BigInt(202) }
          : { id: BigInt(101), status: "cancelled", discountTotal: 0 },
      ),
    );

    await expect(
      updateBooking(BigInt(101), { ...INPUT, customerId: "7", internalNote: null, paymentMethod: "cash" as const }, BigInt(3)),
    ).rejects.toMatchObject({ status: 409, message: "This booking was replaced by a change." });
    expect(transactionMock).not.toHaveBeenCalled();
  });
});

describe("bookingChainIds", () => {
  beforeEach(resetMocks);

  it("walks back to the original and forward to the current booking", async () => {
    // 202 replaced 101 and was replaced by 303.
    bookingFindUniqueMock.mockImplementation(({ where }: { where: { id?: bigint; modifiedFromId?: bigint } }) => {
      if (where.id === BigInt(202)) return Promise.resolve({ modifiedFromId: BigInt(101) });
      if (where.id === BigInt(101)) return Promise.resolve({ modifiedFromId: null });
      if (where.modifiedFromId === BigInt(202)) return Promise.resolve({ id: BigInt(303) });
      return Promise.resolve(null);
    });

    await expect(bookingChainIds(BigInt(202))).resolves.toEqual([BigInt(101), BigInt(202), BigInt(303)]);
  });
});

describe("cancel refund — a replacement booking", () => {
  beforeEach(resetMocks);

  it("refunds the carried amount plus the extra paid on a replacement booking", async () => {
    // B: total $20 = $15 carried from A (paid by KHQR on A) + $5 Credit on B.
    txBooking.findUnique.mockResolvedValue({ source: "mini_app", paymentMethod: { code: "credits" } });
    txCreditHistoryLog.findMany.mockResolvedValue([{ amount: -5 }]);
    txPayment.findFirst.mockResolvedValue(null);
    txPayment.findMany.mockResolvedValue([]);
    mockAllocations([{ amount: 15, paymentMethod: { code: "carried" } }]);
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txBooking.findUniqueOrThrow.mockResolvedValue({
      id: BigInt(202), customerId: BigInt(7), total: 20,
      customer: { id: BigInt(7), uuid: "c-7", creditBalance: 0 }, court: { branch: {} }, bookingSlots: [],
    });
    refundMock.mockResolvedValue({ balanceAfter: 20 });

    const r = await cancelBooking(BigInt(202), null, { refundCreditToCustomer: true });

    expect(r.refunded).toBe(20);
  });
});
