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
  // Top-level customer mock — distinct from `txCustomer` below, which only
  // answers reads made inside `$transaction`. `quoteCustomerBooking` reads
  // the customer's balance outside any transaction, so it needs this one.
  const customerDb = { findUniqueOrThrow: vi.fn() };
  // Top-level payment-method mock — distinct from `txPaymentMethod` below.
  // The walk-in counter method is resolved OUTSIDE the booking transaction
  // (it's configuration, not contended state), so it needs its own stand-in.
  const paymentMethodDb = { findUnique: vi.fn() };
  const txBooking = { create: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() };
  const txCustomer = { findUniqueOrThrow: vi.fn() };
  const txCouponRedemption = { create: vi.fn(), updateMany: vi.fn() };
  const txPayment = { findFirst: vi.fn() };
  const txBookingSlot = { deleteMany: vi.fn() };
  const txCreditHistoryLog = { findFirst: vi.fn() };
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
    booking: { findFirst: bookingFindFirstMock },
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
  cancelBooking,
  quoteCustomerBooking,
  BOOKING_HOLD_MINUTES,
} = await import("./bookings");
const { InsufficientCreditError } = await import("./customers");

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
  txPaymentMethod.findUniqueOrThrow.mockImplementation(
    ({ where }: { where: { code: string } }) =>
      Promise.resolve({
        id: where.code === "credits" ? BigInt(900) : BigInt(901),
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
  txCreditHistoryLog.findFirst.mockResolvedValue(null);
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

  it("never records a counter method for a Mini App booking", async () => {
    await createCustomerBooking(INPUT, BigInt(7));

    expect(paymentMethodDb.findUnique).not.toHaveBeenCalled();
    expect(txBooking.create.mock.calls[0][0].data.paymentMethodId).toBeNull();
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
    txCreditHistoryLog.findFirst.mockResolvedValue({ amount: -20 });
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
    txCreditHistoryLog.findFirst.mockResolvedValue(null);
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
    txCreditHistoryLog.findFirst.mockResolvedValue({ amount: -12 });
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

  it("refunds nothing, and never calls refundCustomerCreditTx, when neither source paid anything", async () => {
    txCreditHistoryLog.findFirst.mockResolvedValue(null);
    txPayment.findFirst.mockResolvedValue(null);

    const result = await cancelBooking(BigInt(101), null, { refundCreditToCustomer: true });

    expect(refundMock).not.toHaveBeenCalled();
    expect(result.refunded).toBe(0);
  });

  it("skips both paid-source lookups and never refunds when the caller doesn't opt in", async () => {
    await cancelBooking(BigInt(101), BigInt(9));

    expect(txPayment.findFirst).not.toHaveBeenCalled();
    expect(txCreditHistoryLog.findFirst).not.toHaveBeenCalled();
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
