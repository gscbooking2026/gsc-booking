import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaywayError } from "@/lib/payments/payway";

// Hand-rolled stand-ins for the Prisma client and the PayWay wire client,
// following the same fakeTx pattern as lib/core/customers.test.ts — the
// money path in settlePayment/createTopupPayment is pure decision logic
// wired to two I/O boundaries (Prisma, PayWay), and both are mockable
// without needing a real database or network call.
const {
  paymentDb,
  creditPackageDb,
  paymentMethodDb,
  bookingDb,
  creditHistoryLogDb,
  txPayment,
  txBooking,
  txBookingSlot,
  txCreditHistoryLog,
  txCouponRedemption,
  txCustomer,
  txPaymentBooking,
  txQueryRaw,
  transactionMock,
  paywayMocks,
  topUpMock,
} = vi.hoisted(() => {
    const paymentDb = {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    };
    const creditPackageDb = { findFirst: vi.fn() };
    const paymentMethodDb = { findUnique: vi.fn() };
    const bookingDb = { findMany: vi.fn() };
    // C2: resolveSettledAs's "already-settled" path reads creditHistoryLog
    // outside any transaction (the top-of-function claimable check), so the
    // top-level prisma mock needs it alongside the tx one below.
    const creditHistoryLogDb = { findFirst: vi.fn() };
    // The tx objects handed to the $transaction callback — deliberately
    // separate mocks from paymentDb/bookingDb, since real Prisma hands the
    // callback a distinct transaction client.
    const txPayment = { updateMany: vi.fn(), findUniqueOrThrow: vi.fn() };
    const txBooking = { updateMany: vi.fn(), findUniqueOrThrow: vi.fn(), findMany: vi.fn(), update: vi.fn() };
    // The highest booking number issued so far (nextBookingNos).
    const txQueryRaw = vi.fn();
    const txBookingSlot = { deleteMany: vi.fn(), findMany: vi.fn(), createMany: vi.fn() };
    const txCreditHistoryLog = { findFirst: vi.fn(), create: vi.fn() };
    const txCouponRedemption = { updateMany: vi.fn(), create: vi.fn() };
    // Backs the REAL debitCustomerCreditTx (see the customers mock below) —
    // its balance guard (updateMany) and re-read (findUniqueOrThrow).
    const txCustomer = { updateMany: vi.fn(), findUniqueOrThrow: vi.fn() };
    // The payment's bookings (payment_bookings, 2026-12-04 multi-court).
    const txPaymentBooking = { findMany: vi.fn() };
    const transactionMock = vi.fn(async (cb: (tx: unknown) => unknown) =>
      cb({
        payment: txPayment,
        booking: txBooking,
        bookingSlot: txBookingSlot,
        creditHistoryLog: txCreditHistoryLog,
        couponRedemption: txCouponRedemption,
        customer: txCustomer,
        paymentBooking: txPaymentBooking,
        $queryRaw: txQueryRaw,
      }),
    );
    const paywayMocks = {
      checkTransaction: vi.fn(),
      getTransactionDetail: vi.fn(),
      createTransaction: vi.fn(),
      generateTranId: vi.fn(() => "GSC-260915-TESTMOCK"),
      mapStatusCode: vi.fn(),
    };
    const topUpMock = vi.fn();
    return {
      paymentDb,
      creditPackageDb,
      paymentMethodDb,
      bookingDb,
      creditHistoryLogDb,
      txPayment,
      txBooking,
      txBookingSlot,
      txCreditHistoryLog,
      txCouponRedemption,
      txCustomer,
      txPaymentBooking,
      txQueryRaw,
      transactionMock,
      paywayMocks,
      topUpMock,
    };
  });

vi.mock("@/lib/prisma", () => ({
  prisma: {
    payment: paymentDb,
    creditPackage: creditPackageDb,
    paymentMethod: paymentMethodDb,
    booking: bookingDb,
    creditHistoryLog: creditHistoryLogDb,
    $transaction: transactionMock,
  },
}));

// PaywayError, paywayConfig etc. pass through untouched — only the network
// calls are replaced, so settlePayment's real `instanceof PaywayError` and
// `mapStatusCode` wiring stays exercised where it matters and mocked only at
// the actual I/O boundary.
vi.mock("@/lib/payments/payway", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/payments/payway")>();
  return { ...actual, ...paywayMocks };
});

// topUpCustomerCreditTx is replaced with a bare spy (topUpMock) — its own
// side effects aren't the thing under test here, only that settlePayment
// calls it with the right arguments (matching the existing "hold expired"
// branch's tests). debitCustomerCreditTx is left as the REAL implementation
// so its balance-guard query shape (tx.customer.updateMany) is exercised for
// real against the txCustomer mock above — that's what proves settlePayment
// wires the credit debit correctly, not a hand-rolled stand-in.
vi.mock("@/lib/core/customers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/customers")>();
  return { ...actual, topUpCustomerCreditTx: topUpMock };
});

const { notifyMock, notifyModifiedMock, topUpNotifyMock } = vi.hoisted(() => ({
  notifyMock: vi.fn(),
  notifyModifiedMock: vi.fn(),
  topUpNotifyMock: vi.fn(),
}));
vi.mock("@/lib/core/booking-notice", () => ({ notifyBookingConfirmed: notifyMock, notifyBookingModified: notifyModifiedMock }));
vi.mock("@/lib/core/topup-notice", () => ({ notifyTopUpSucceeded: topUpNotifyMock }));
vi.mock("@/lib/core/credit-notice", () => ({ notifyPaymentCredited: vi.fn() }));

const {
  amountsAgree,
  claimableStatesFor,
  createBookingPayment,
  createTopupPayment,
  expireStaleBookingHolds,
  listOpenBookingPaymentForCustomer,
  listOpenTopupForCustomer,
  RESUMABLE_TOPUP_GRACE_MS,
  settlePayment,
  RESUMABLE_BOOKING_PAYMENT_MAX_AGE_MINUTES,
  BOOKING_PAYMENT_LIFETIME_MINUTES,
  PaymentError,
  CREDITED_ACTION_HOLD_EXPIRED,
  CREDITED_ACTION_BALANCE_SPENT,
  CREDITED_ACTION_NOTHING_TO_APPLY,
  abandonCheckout,
  releaseBookingHold,
} = await import("./payments");
const { BOOKING_HOLD_MINUTES } = await import("./bookings");

function resetMocks() {
  vi.clearAllMocks();
  transactionMock.mockImplementation(async (cb: (tx: unknown) => unknown) =>
    cb({
      payment: txPayment,
      booking: txBooking,
      bookingSlot: txBookingSlot,
      creditHistoryLog: txCreditHistoryLog,
      couponRedemption: txCouponRedemption,
      customer: txCustomer,
      paymentBooking: txPaymentBooking,
      $queryRaw: txQueryRaw,
    }),
  );
  // Bookings still without a number — none, unless a test says so.
  txBooking.findMany.mockResolvedValue([]);
  paywayMocks.generateTranId.mockImplementation(() => "GSC-260915-TESTMOCK");
  creditHistoryLogDb.findFirst.mockResolvedValue(null);
  txCreditHistoryLog.findFirst.mockResolvedValue(null);
  // Real prisma.payment.update returns a promise, and the ABA hand-off write
  // in createTopupPayment/createBookingPayment chains .catch() onto it. A
  // bare vi.fn() returns undefined, which would make every checkout in here
  // blow up on a TypeError the production code never sees.
  paymentDb.update.mockResolvedValue({});
  // Defaults so the REAL debitCustomerCreditTx (see the customers mock
  // above) doesn't blow up on tests that don't care about the credit path.
  txCustomer.updateMany.mockResolvedValue({ count: 1 });
  txCustomer.findUniqueOrThrow.mockResolvedValue({ creditBalance: 0 });
  // A claimed booking is an ordinary one (not a change) unless a test says so.
  txBooking.findUniqueOrThrow.mockResolvedValue({ referenceBookingId: null });
  // No payment_bookings rows unless a test says so: the payment's own
  // bookingId is the fallback, so the single-booking tests read as before.
  txPaymentBooking.findMany.mockResolvedValue([]);
}

function basePayment(overrides: Record<string, unknown> = {}) {
  return {
    id: BigInt(1),
    tranId: "TP-1",
    purpose: "topup",
    status: "pending",
    amount: 20,
    // The checkout-time snapshot: a booking payment of the whole total, so no
    // credit was promised on top of it.
    courtTotal: 20,
    discountTotal: 0,
    creditsGranted: 100,
    customerId: BigInt(7),
    ...overrides,
  };
}

describe("claimableStatesFor", () => {
  it("lets an expired top-up still settle", () => {
    // The customer's money left their account. Our hold timer lapsing is
    // our problem, not theirs — they get the credits they paid for.
    expect(claimableStatesFor("topup")).toEqual(["pending", "expired"]);
  });

  it("lets an expired booking payment still settle", () => {
    // Phase 2: the confirm-vs-credit decision no longer lives on the
    // payment's claimable set — it lives on the *booking* claim inside
    // settlePayment (tx.booking.updateMany where status: "pending"). If the
    // court's hold already lapsed, that nested claim finds nothing and the
    // customer is credited instead of confirmed; if it's still valid, the
    // booking is confirmed. Either way settlePayment must be allowed to
    // *reach* that decision, so `expired` must stay claimable here — leaving
    // it `["pending"]` would strand a late-but-real ABA payment forever the
    // moment expireStaleBookingHolds sweeps it, which is exactly the failure
    // class this design exists to prevent.
    expect(claimableStatesFor("booking")).toEqual(["pending", "expired"]);
  });

  it("never includes a terminal state for either purpose", () => {
    for (const purpose of ["topup", "booking"]) {
      expect(claimableStatesFor(purpose)).not.toContain("confirmed");
      expect(claimableStatesFor(purpose)).not.toContain("failed");
    }
  });

  it("falls back to the strict set for an unrecognised purpose", () => {
    expect(claimableStatesFor("something-new")).toEqual(["pending"]);
  });
});

describe("amountsAgree", () => {
  it("accepts an exact match", () => {
    expect(amountsAgree(20, 20)).toBe(true);
  });

  it("accepts a match that differs only by float representation", () => {
    expect(amountsAgree(20.1 + 0.2, 20.3)).toBe(true);
  });

  it("rejects any real difference, however small", () => {
    expect(amountsAgree(20, 20.01)).toBe(false);
  });

  it("rejects a missing reported amount rather than assuming agreement", () => {
    // An absent total from PayWay is unknown, not equal. Crediting on
    // "undefined == what we expected" is how you grant credits for a payment
    // that never happened.
    expect(amountsAgree(undefined, 20)).toBe(false);
  });
});

// The suites below cover the money path itself — settlePayment and
// createTopupPayment — using mocked Prisma and PayWay clients. These aren't
// "needs a DB" branches: they're pure decision logic wired to two I/O
// boundaries, and mocking those boundaries pins the decisions without one.
// Fix round 1 (2026-09-15) found four such branches untested; these close
// that gap.

describe("settlePayment — the conditional claim", () => {
  beforeEach(resetMocks);

  it("never credits the customer when the claim finds nothing to update", async () => {
    // Two callers (webhook + poll) can both pass the initial status guard.
    // Only one may win the updateMany; the loser must not also credit.
    paymentDb.findUnique.mockResolvedValue(basePayment());
    paywayMocks.checkTransaction.mockResolvedValue({
      paymentStatusCode: 0,
      apv: "APV1",
      total: 20,
      raw: {},
    });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
    txPayment.updateMany.mockResolvedValue({ count: 0 });
    // Someone else settled it first — the row now really says "confirmed".
    txPayment.findUniqueOrThrow.mockResolvedValue({ ...basePayment(), status: "confirmed" });

    const result = await settlePayment("TP-1");

    expect(topUpMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      settled: false,
      reason: "already-settled",
      status: "confirmed",
      settledAs: "topup",
      creditedReason: null,
    });
  });

  it("reports the row's actual status on a lost claim, never a hardcoded 'confirmed'", async () => {
    // Concrete under-credit from the review: a poll marks the row `failed`
    // (declined) between another caller's guard check and its claim attempt.
    // The claim then finds nothing to update — but the row is `failed`, not
    // `confirmed`, and the caller must be told that, not lied to.
    paymentDb.findUnique.mockResolvedValue(basePayment());
    paywayMocks.checkTransaction.mockResolvedValue({
      paymentStatusCode: 0,
      apv: "APV1",
      total: 20,
      raw: {},
    });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
    txPayment.updateMany.mockResolvedValue({ count: 0 });
    txPayment.findUniqueOrThrow.mockResolvedValue({ ...basePayment(), status: "failed" });

    const result = await settlePayment("TP-1");

    expect(result.status).toBe("failed");
    expect(result.status).not.toBe("confirmed");
  });

  it("never calls topUpCustomerCreditTx for a booking payment whose hold is still valid", async () => {
    // Confirmed booking claim (the hold was still valid): the booking is
    // confirmed and NO credit ledger row is written — a direct ABA payment
    // creates a payments row and does not touch the credit ledger
    // (ARCHITECTURE.md line 102).
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9) }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({
      paymentStatusCode: 0,
      apv: "APV1",
      total: 20,
      raw: {},
    });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    // The nested booking claim wins: the hold was still `pending`.
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    const result = await settlePayment("TP-1");

    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [BigInt(9)] }, status: "pending" },
      data: { status: "paid" },
    });
    expect(topUpMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "booking",
      creditedReason: null,
    });
  });

  it("credits the customer for payment.amount when the booking claim finds the hold already lapsed", async () => {
    // Lost booking claim (claimedBooking.count === 0): the hold lapsed (or
    // the booking was cancelled) and the court is gone by the time ABA
    // approved the payment. This venue always refunds as credit, never back
    // to the original method (ARCHITECTURE.md), so the fix is to credit the
    // customer for what they actually paid, leaving the booking as it is.
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9), amount: 37.5 }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({
      paymentStatusCode: 0,
      apv: "APV1",
      total: 37.5,
      raw: {},
    });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    // The nested booking claim loses: the hold already lapsed.
    txBooking.updateMany.mockResolvedValue({ count: 0 });

    const result = await settlePayment("TP-1");

    expect(topUpMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      37.5,
      expect.objectContaining({ action: expect.stringContaining("hold expired") }),
    );
    // Two different things now reach the customer's "you've been credited"
    // screen, and they are not interchangeable: this one really is the hold
    // lapsing. The other (below) is the balance being spent by a booking that
    // settled first, where the hold had NOT lapsed and the customer's credits
    // were never taken. Telling the second story with the first one's words
    // states something untrue about the customer's own money.
    expect(result).toEqual({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "credit",
      creditedReason: "hold-expired",
    });
  });

  it("restricts the claim's where clause to the claimable status set for the payment's purpose", async () => {
    // The assertion that would have caught the claim silently widening (or
    // the audit-field write aborting it) before it reaches production.
    paymentDb.findUnique.mockResolvedValue(basePayment({ purpose: "booking" }));
    paywayMocks.checkTransaction.mockResolvedValue({
      paymentStatusCode: 0,
      apv: "APV1",
      total: 20,
      raw: {},
    });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
    txPayment.updateMany.mockResolvedValue({ count: 1 });

    await settlePayment("TP-1");

    expect(txPayment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: claimableStatesFor("booking") },
        }),
      }),
    );
  });
});

// C2: Payment.status lands on "confirmed" for a booking-purpose payment
// whether the nested booking claim won ("booking" — the court is theirs) or
// lost ("credit" — the hold lapsed and they were credited instead). Before
// this fix the poll route could only ever report "confirmed", and
// book-client.tsx showed the full "YOU'RE BOOKED!" receipt for both,
// including the case where the customer holds no court at all.
describe("settlePayment — settledAs discriminator (C2)", () => {
  beforeEach(resetMocks);

  it("reports settledAs: 'topup' when a topup settles here", async () => {
    paymentDb.findUnique.mockResolvedValue(basePayment());
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0, apv: "APV1", total: 20, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
    txPayment.updateMany.mockResolvedValue({ count: 1 });

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBe("topup");
  });

  it("reports settledAs: null for every early-exit outcome that never settles anything", async () => {
    paymentDb.findUnique.mockResolvedValue(basePayment());
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 3, total: 20, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "declined", isApproved: false });

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBeNull();
  });

  it("reports settledAs: null for not-found", async () => {
    paymentDb.findUnique.mockResolvedValue(null);

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBeNull();
  });

  describe("re-derived for a payment this call did not just settle (already-settled)", () => {
    it("reports 'booking' for an already-confirmed booking payment with no credit ledger row", async () => {
      // The claimable check at the top of settlePayment short-circuits before
      // ever calling PayWay — this is a poll landing after the booking claim
      // already won.
      paymentDb.findUnique.mockResolvedValue(
        basePayment({ purpose: "booking", status: "confirmed", creditsGranted: null, bookingId: BigInt(9) }),
      );
      creditHistoryLogDb.findFirst.mockResolvedValue(null);

      const result = await settlePayment("TP-1");

      expect(result).toEqual({
        settled: false,
        reason: "already-settled",
        status: "confirmed",
        settledAs: "booking",
        creditedReason: null,
      });
      expect(creditHistoryLogDb.findFirst).toHaveBeenCalledWith({
        where: { paymentId: BigInt(1) },
      });
    });

    it("reports 'credit' for an already-confirmed booking payment that has a credit-ledger row for it", async () => {
      paymentDb.findUnique.mockResolvedValue(
        basePayment({ purpose: "booking", status: "confirmed", creditsGranted: null, bookingId: BigInt(9) }),
      );
      creditHistoryLogDb.findFirst.mockResolvedValue({
        id: BigInt(500),
        paymentId: BigInt(1),
        action: CREDITED_ACTION_HOLD_EXPIRED,
      });

      const result = await settlePayment("TP-1");

      expect(result.settledAs).toBe("credit");
      expect(result.creditedReason).toBe("hold-expired");
    });

    it("re-derives the balance-spent reason from the ledger row's action, not the hold-expired one", async () => {
      // The two branches write distinct `action` strings and that is the only
      // durable trace of which one ran, so a poll that arrives after the fact
      // reads the reason back from there rather than assuming the commoner
      // case.
      paymentDb.findUnique.mockResolvedValue(
        basePayment({ purpose: "booking", status: "confirmed", creditsGranted: null, bookingId: BigInt(9) }),
      );
      creditHistoryLogDb.findFirst.mockResolvedValue({
        id: BigInt(500),
        paymentId: BigInt(1),
        action: CREDITED_ACTION_BALANCE_SPENT,
      });

      const result = await settlePayment("TP-1");

      expect(result.settledAs).toBe("credit");
      expect(result.creditedReason).toBe("balance-spent");
    });

    it("reports a null reason, not a guessed one, for a ledger row whose action it doesn't recognise", async () => {
      // A row written by some future path, or by staff. "credited" is still
      // true and still the right screen; the cause is not known, so nothing is
      // asserted about it and the screen falls back to copy that claims no
      // cause.
      paymentDb.findUnique.mockResolvedValue(
        basePayment({ purpose: "booking", status: "confirmed", creditsGranted: null, bookingId: BigInt(9) }),
      );
      creditHistoryLogDb.findFirst.mockResolvedValue({
        id: BigInt(500),
        paymentId: BigInt(1),
        action: "Manual adjustment by staff",
      });

      const result = await settlePayment("TP-1");

      expect(result.settledAs).toBe("credit");
      expect(result.creditedReason).toBeNull();
    });

    it("never queries creditHistoryLog for a payment that isn't confirmed", async () => {
      paymentDb.findUnique.mockResolvedValue(basePayment({ status: "failed" }));

      const result = await settlePayment("TP-1");

      expect(result.settledAs).toBeNull();
      expect(creditHistoryLogDb.findFirst).not.toHaveBeenCalled();
    });

    it("re-derives settledAs the same way for the in-transaction lost-claim race (tx.creditHistoryLog, not the top-level client)", async () => {
      paymentDb.findUnique.mockResolvedValue(
        basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9) }),
      );
      paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0, apv: "APV1", total: 20, raw: {} });
      paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
      paywayMocks.getTransactionDetail.mockResolvedValue(null);
      txPayment.updateMany.mockResolvedValue({ count: 0 });
      txPayment.findUniqueOrThrow.mockResolvedValue({
        id: BigInt(1),
        purpose: "booking",
        status: "confirmed",
      });
      txCreditHistoryLog.findFirst.mockResolvedValue({
        id: BigInt(501),
        paymentId: BigInt(1),
        action: CREDITED_ACTION_BALANCE_SPENT,
      });

      const result = await settlePayment("TP-1");

      expect(result).toEqual({
        settled: false,
        reason: "already-settled",
        status: "confirmed",
        settledAs: "credit",
        creditedReason: "balance-spent",
      });
      expect(txCreditHistoryLog.findFirst).toHaveBeenCalledWith({ where: { paymentId: BigInt(1) } });
      // The top-level client is never used for this — only the tx client.
      expect(creditHistoryLogDb.findFirst).not.toHaveBeenCalled();
    });
  });
});

// Task 5: a split booking (Task 4) bills ABA only for what credit doesn't
// cover, so its credit half is the checkout's total (courtTotal less the
// promo, snapshotted on the Payment row) less the payment. This is
// where that half is actually spent: in the SAME transaction that confirms the
// booking, so either the customer gets the court and pays both halves, or
// neither happens.
describe("settlePayment — a split booking", () => {
  beforeEach(resetMocks);

  function mockApprovedBooking(amount: number, courtTotal = 24, discountTotal = 0) {
    // $24 checkout, $9 by ABA — $15 promised from credit.
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9), amount, courtTotal, discountTotal }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({
      paymentStatusCode: 0,
      apv: "APV1",
      total: amount,
      raw: {},
    });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 1 });
  }

  /* The credit half is spent here and nowhere else, in the same transaction
   * that confirms the booking: either the customer gets their court and pays
   * both halves, or neither happens. */
  it("debits the promised credit and confirms the booking in one transaction", async () => {
    mockApprovedBooking(9);

    const result = await settlePayment("TP-1");

    expect(result).toEqual({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "booking",
      creditedReason: null,
    });
    // The real debitCustomerCreditTx's balance guard — proves the credit
    // half (24 − 9 = 15) was debited, not the payment's bank amount (9) and
    // not the booking total.
    expect(txCustomer.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(7), creditBalance: { gte: 15 } },
      data: { creditBalance: { decrement: 15 } },
    });
    // The booking is never reverted on the happy path — only ever claimed
    // once.
    expect(txBooking.updateMany).toHaveBeenCalledTimes(1);
  });

  /* The concurrency case: the customer started two split bookings against the
   * same balance and the other one settled first, so the balance is gone by
   * the time this one tries to spend it. debitCustomerCreditTx throws rather
   * than returning a count, so settlePayment must catch it — letting it
   * propagate would roll back the whole transaction (including the payment
   * claim itself) and leave the payment claimable forever. Confirming the
   * booking anyway would hand over a court for less than it cost, so it is
   * left alone and the bank money becomes credit instead — the same posture
   * this file already takes when a hold has lapsed. */
  it("credits the customer instead of confirming when the balance is gone", async () => {
    mockApprovedBooking(9);
    // The balance guard inside the real debitCustomerCreditTx matches
    // nothing — this is what makes it throw "Insufficient credit balance.".
    txCustomer.updateMany.mockResolvedValue({ count: 0 });

    const result = await settlePayment("TP-1");

    expect(result).toEqual({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "credit",
      creditedReason: "balance-spent",
    });
    // The claim this branch made moments earlier is undone, and the booking
    // released right here exactly as a lapsed hold is — failed, its slots
    // freed, its coupon use handed back — so the court isn't handed over for
    // less than it cost and nothing is left "pending" waiting for a sweep.
    expect(txBooking.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: BigInt(9), status: "paid" },
      data: { status: "pending" },
    });
    expect(txBooking.updateMany).toHaveBeenNthCalledWith(3, {
      where: { id: BigInt(9), status: "pending" },
      data: { status: "failed" },
    });
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: BigInt(9) } });
    expect(txCouponRedemption.updateMany).toHaveBeenCalledWith({
      where: { bookingId: BigInt(9) },
      data: { isActive: false },
    });
    // Credited for what the bank actually took, which is Payment.amount
    // (the bank-due half), not the booking total and not the credit half.
    expect(topUpMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      9,
      expect.objectContaining({
        action: expect.stringContaining("credit balance spent elsewhere"),
      }),
    );
  });

  /* A booking whose payment is its whole total is a plain ABA booking.
   * Nothing about its settlement may change. */
  it("leaves a plain ABA booking exactly as it was", async () => {
    mockApprovedBooking(35, 35);

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBe("booking");
    expect(txCustomer.updateMany).not.toHaveBeenCalled();
    expect(topUpMock).not.toHaveBeenCalled();
  });

  /* Workflow finding (2026-10-23): the credit half comes from the checkout's
   * own snapshot, never the booking's live total. Staff extending a pending
   * KHQR booking must not turn into a credit debit the customer never agreed
   * to — settlement reads no booking total at all. */
  it("takes no credit for a KHQR checkout of the whole total, whatever the booking says now", async () => {
    mockApprovedBooking(24, 24);

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBe("booking");
    expect(txCustomer.updateMany).not.toHaveBeenCalled();
  });

  it("nets the promo off the snapshot: $30 less $6 promo, $9 by ABA → $15 credit", async () => {
    mockApprovedBooking(9, 30, 6);

    await settlePayment("TP-1");

    expect(txCustomer.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(7), creditBalance: { gte: 15 } },
      data: { creditBalance: { decrement: 15 } },
    });
  });

  /* F1 (review fix): only the balance guard losing (InsufficientCreditError)
   * is a business outcome this branch is entitled to absorb. Any other
   * failure inside debitCustomerCreditTx — e.g. the re-read after the
   * balance's decrement has already applied hitting a Prisma error — must
   * propagate so the whole transaction rolls back (undoing that decrement
   * too) and the payment stays claimable for the next poll, rather than the
   * catch swallowing it, committing a decremented-but-unlogged balance, and
   * topping the customer back up on top of that. */
  it("propagates an unrelated throw from the debit instead of converting it into a credit", async () => {
    mockApprovedBooking(9);
    // Not the balance guard (txCustomer.updateMany keeps its default
    // { count: 1 } from resetMocks) — this simulates a failure from
    // somewhere else inside the real debitCustomerCreditTx, e.g. Prisma's
    // P2025 from the post-decrement findUniqueOrThrow.
    txCustomer.findUniqueOrThrow.mockRejectedValue(new Error("Record not found (P2025)"));

    await expect(settlePayment("TP-1")).rejects.toThrow("Record not found (P2025)");

    expect(topUpMock).not.toHaveBeenCalled();
  });
});

/* Workflow finding (2026-10-23): a payment whose purpose has no handler — a
 * change payment left over from the removed Modify flow — used to be marked
 * confirmed with nothing recorded. The money arrived, so it becomes credit. */
describe("settlePayment — a purpose with nothing to apply it to", () => {
  beforeEach(resetMocks);

  function mockApproved(purpose: string) {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose, creditsGranted: null, bookingId: BigInt(55), amount: 12, courtTotal: 12 }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0, apv: "APV1", total: 12, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
    txPayment.updateMany.mockResolvedValue({ count: 1 });
  }

  it("credits what was paid instead of confirming it into nothing", async () => {
    mockApproved("modification");

    const result = await settlePayment("TP-1");

    expect(result).toMatchObject({ settled: true, status: "confirmed", settledAs: "credit", creditedReason: null });
    expect(topUpMock).toHaveBeenCalledWith(expect.anything(), BigInt(7), 12, {
      action: "Payment credited — nothing left to apply it to",
      paymentId: BigInt(1),
    });
    expect(txBooking.updateMany).not.toHaveBeenCalled();
  });

  it("reads back as credit when another caller already settled it", async () => {
    mockApproved("modification");
    txPayment.updateMany.mockResolvedValue({ count: 0 });
    txPayment.findUniqueOrThrow.mockResolvedValue(
      basePayment({ purpose: "modification", status: "confirmed", creditsGranted: null }),
    );
    txCreditHistoryLog.findFirst.mockResolvedValue({ action: "Payment credited — nothing left to apply it to" });

    const result = await settlePayment("TP-1");

    expect(result).toMatchObject({ settled: false, reason: "already-settled", settledAs: "credit" });
    expect(topUpMock).not.toHaveBeenCalled();
  });
});

describe("settlePayment — early exits never reach the transaction", () => {
  beforeEach(resetMocks);

  it("returns on a non-approved status without ever calling $transaction", async () => {
    paymentDb.findUnique.mockResolvedValue(basePayment());
    paywayMocks.checkTransaction.mockResolvedValue({
      paymentStatusCode: 3,
      total: 20,
      raw: {},
    });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "declined", isApproved: false });

    const result = await settlePayment("TP-1");

    expect(transactionMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      settled: false,
      reason: "not-approved",
      status: "declined",
      settledAs: null,
      creditedReason: null,
    });
  });

  it("returns on amount mismatch before ever calling getTransactionDetail", async () => {
    paymentDb.findUnique.mockResolvedValue(basePayment());
    paywayMocks.checkTransaction.mockResolvedValue({
      paymentStatusCode: 0,
      apv: "APV1",
      total: 999, // does not agree with basePayment().amount === 20
      raw: {},
    });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });

    const result = await settlePayment("TP-1");

    expect(paywayMocks.getTransactionDetail).not.toHaveBeenCalled();
    expect(transactionMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      settled: false,
      reason: "amount-mismatch",
      status: "pending",
      settledAs: null,
      creditedReason: null,
    });
  });
});

describe("settlePayment — creditsGranted guard", () => {
  beforeEach(resetMocks);

  it("refuses to settle a top-up with no positive creditsGranted snapshot", async () => {
    // Number(null) === 0, not NaN — unguarded, this would silently confirm
    // the payment and write a 0-credit ledger row instead of failing loudly.
    paymentDb.findUnique.mockResolvedValue(basePayment({ creditsGranted: null }));
    paywayMocks.checkTransaction.mockResolvedValue({
      paymentStatusCode: 0,
      apv: "APV1",
      total: 20,
      raw: {},
    });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });

    await expect(settlePayment("TP-1")).rejects.toBeInstanceOf(PaymentError);
    expect(transactionMock).not.toHaveBeenCalled();
    expect(topUpMock).not.toHaveBeenCalled();
  });
});

describe("settlePayment — the detail fetch is an audit field, not a gate", () => {
  beforeEach(resetMocks);

  it("settles successfully and omits attributes when the detail fetch throws", async () => {
    paymentDb.findUnique.mockResolvedValue(basePayment());
    paywayMocks.checkTransaction.mockResolvedValue({
      paymentStatusCode: 0,
      apv: "APV1",
      total: 20,
      raw: {},
    });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockRejectedValue(
      new PaywayError("PayWay transaction-detail was unreachable", "transport"),
    );
    txPayment.updateMany.mockResolvedValue({ count: 1 });

    const result = await settlePayment("TP-1");

    expect(result).toEqual({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "topup",
      creditedReason: null,
    });
    const writeData = txPayment.updateMany.mock.calls[0][0].data;
    expect(writeData).not.toHaveProperty("attributes");
  });

  it("stores PayWay's detail as attributes when the fetch succeeds", async () => {
    paymentDb.findUnique.mockResolvedValue(basePayment());
    paywayMocks.checkTransaction.mockResolvedValue({
      paymentStatusCode: 0,
      apv: "APV1",
      total: 20,
      raw: {},
    });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue({ tran_id: "TP-1", some: "detail" });
    txPayment.updateMany.mockResolvedValue({ count: 1 });

    await settlePayment("TP-1");

    const writeData = txPayment.updateMany.mock.calls[0][0].data;
    expect(writeData.attributes).toEqual({ tran_id: "TP-1", some: "detail" });
  });
});

describe("createTopupPayment — failed is terminal only on positive proof", () => {
  beforeEach(resetMocks);

  it("leaves the row pending, not failed, when PayWay is unreachable (transport)", async () => {
    creditPackageDb.findFirst.mockResolvedValue({
      id: BigInt(1),
      price: 20,
      credits: 100,
    });
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockRejectedValue(
      new PaywayError("PayWay purchase was unreachable", "transport"),
    );

    await expect(
      createTopupPayment({ creditPackageId: "1", paymentOption: "abapay_khqr" }, BigInt(7)),
    ).rejects.toBeInstanceOf(PaymentError);

    // The row keeps whatever status prisma.payment.create gave it (pending) —
    // updateMany is never called to mark it failed, because ABA may have
    // created the transaction despite the dropped response.
    expect(paymentDb.updateMany).not.toHaveBeenCalled();
  });

  it("leaves the row pending, not failed, for an ambiguous HTTP-status-coded error", async () => {
    // Round-2 review finding: a non-JSON gateway page (a real, documented
    // PayWay behaviour on timeout) throws a PaywayError whose `code` is the
    // bare HTTP status ("504"), not "transport". Keying failure-vs-pending on
    // `code === "transport"` alone missed this and marked such rows failed —
    // permanently unsettleable, on exactly the case where ABA may have
    // processed the purchase. The fix inverts the default: only a
    // `definitive` PaywayError (a parsed JSON body with ABA's own rejection
    // code) may mark `failed`; a bare status code is not proof and must not.
    creditPackageDb.findFirst.mockResolvedValue({
      id: BigInt(1),
      price: 20,
      credits: 100,
    });
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockRejectedValue(
      new PaywayError("PayWay purchase returned a non-JSON response (HTTP 504)", "504"),
    );

    await expect(
      createTopupPayment({ creditPackageId: "1", paymentOption: "abapay_khqr" }, BigInt(7)),
    ).rejects.toBeInstanceOf(PaymentError);

    expect(paymentDb.updateMany).not.toHaveBeenCalled();
  });

  /* Same reason as the booking path: the top-up sheet also hands the customer
   * to /pay/open, which can only look this up by tran_id. */
  it("stores ABA's checkout page URL on the row for /pay/open to look up", async () => {
    creditPackageDb.findFirst.mockResolvedValue({ id: BigInt(1), price: 20, credits: 100 });
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({
      statusCode: "0",
      message: "ok",
      checkoutQrUrl: "https://checkout-sandbox.payway.com.kh/c/topup9",
    });

    await createTopupPayment({ creditPackageId: "1", paymentOption: "abapay_khqr" }, BigInt(7));

    expect(paymentDb.update).toHaveBeenCalledWith({
      where: { id: BigInt(5) },
      data: expect.objectContaining({
        abaCheckoutUrl: "https://checkout-sandbox.payway.com.kh/c/topup9",
      }),
    });
  });

  /* A popup checkout (Telegram Desktop/Web) is navigated by ABA's plugin to
   * these URLs INSIDE the Mini App. TopUpConfirming — the only thing that
   * resumes an unsettled top-up — mounts on Home (via BalanceCard, moved off
   * My Bookings 2026-10-07), so any other page would land the customer
   * somewhere with nothing acknowledging the top-up. */
  it("returns the customer to Home, carrying the tranId, on both success and cancel", async () => {
    vi.stubEnv("ABA_PAYWAY_CONTINUE_SUCCESS_URL", "https://app.example.com");
    creditPackageDb.findFirst.mockResolvedValue({ id: BigInt(1), price: 20, credits: 100 });
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({ statusCode: "0", message: "ok" });

    await createTopupPayment({ creditPackageId: "1", paymentOption: "abapay_khqr" }, BigInt(7));

    const [call] = paywayMocks.createTransaction.mock.calls[0];
    const tranId = paymentDb.create.mock.calls[0][0].data.tranId;
    expect(call.continueSuccessUrl).toBe(
      `https://app.example.com/pay/return?to=home&tranId=${tranId}`,
    );
    expect(call.cancelUrl).toBe(
      `https://app.example.com/pay/return?to=home&tranId=${tranId}&cancelled=1`,
    );
    vi.unstubAllEnvs();
  });

  it("does not double up the slash when the configured app URL has a trailing one (top-up)", async () => {
    vi.stubEnv("ABA_PAYWAY_CONTINUE_SUCCESS_URL", "https://app.example.com/");
    creditPackageDb.findFirst.mockResolvedValue({ id: BigInt(1), price: 20, credits: 100 });
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({ statusCode: "0", message: "ok" });

    await createTopupPayment({ creditPackageId: "1", paymentOption: "abapay_khqr" }, BigInt(7));

    const [call] = paywayMocks.createTransaction.mock.calls[0];
    expect(call.continueSuccessUrl).toContain(
      "https://app.example.com/pay/return?to=home&tranId=",
    );
    vi.unstubAllEnvs();
  });

  it("marks the row failed when PayWay issues a definitive business rejection", async () => {
    creditPackageDb.findFirst.mockResolvedValue({
      id: BigInt(1),
      price: 20,
      credits: 100,
    });
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockRejectedValue(
      new PaywayError("PayWay rejected the transaction", "1", true),
    );

    await expect(
      createTopupPayment({ creditPackageId: "1", paymentOption: "abapay_khqr" }, BigInt(7)),
    ).rejects.toBeInstanceOf(PaymentError);

    // updateMany, not update: this is the file's one unconditional terminal
    // write, and it must carry the same conditional-claim shape (a `status`
    // guard in `where`) as every other status transition in this file — see
    // the M1 fix note above `isDefinitiveRejection` in payments.ts.
    expect(paymentDb.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(5), status: "pending" },
      data: { status: "failed" },
    });
  });
});

// createBookingPayment mirrors createTopupPayment's shape exactly (same
// write-before-call ordering, same failure classification) but for a
// booking already holding its court, not a credit package.
function bookingForPayment(overrides: Record<string, unknown> = {}) {
  return {
    id: BigInt(9),
    subTotal: 40,
    discountTotal: 5,
    total: 35,
    ...overrides,
  };
}

describe("createBookingPayment — writes before calling PayWay", () => {
  beforeEach(resetMocks);

  it("creates the Payment row before createTransaction is ever called", async () => {
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    // createTransaction hangs deliberately — if the Payment row were only
    // written after this resolves, this assertion would see zero calls.
    let resolveCreateTransaction!: (v: unknown) => void;
    paywayMocks.createTransaction.mockReturnValue(
      new Promise((resolve) => {
        resolveCreateTransaction = resolve;
      }),
    );

    const pending = createBookingPayment(
      [bookingForPayment()],
      { paymentOption: "abapay_khqr", amount: 35 },
      BigInt(7),
    );

    // Give the microtask queue a turn so createBookingPayment reaches (and
    // blocks on) createTransaction.
    await Promise.resolve();
    await Promise.resolve();

    expect(paymentDb.create).toHaveBeenCalledTimes(1);
    const writeData = paymentDb.create.mock.calls[0][0].data;
    expect(writeData).toEqual(
      expect.objectContaining({
        purpose: "booking",
        bookingId: BigInt(9),
        customerId: BigInt(7),
        amount: 35,
        status: "pending",
        creditsGranted: null,
      }),
    );
    expect(writeData.tranId).toMatch(/^GSC-/);

    resolveCreateTransaction({ statusCode: "0", message: "ok", checkoutQrUrl: "https://qr" });
    await pending;
  });

  /* The Mini App navigates ITSELF to ABA's checkout (book-client.tsx), so
   * these two URLs are the entire way back. Only /book asks
   * GET /api/customer/payments/open for an unfinished payment, so a return to
   * the app root would strand the customer on Home with a paid booking and
   * nothing on screen about it. */
  it("returns the customer to /book, carrying the tranId, on both success and cancel", async () => {
    vi.stubEnv("ABA_PAYWAY_CONTINUE_SUCCESS_URL", "https://app.example.com");
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({
      statusCode: "0",
      message: "ok",
      checkoutQrUrl: "https://qr",
    });

    await createBookingPayment([bookingForPayment()], { paymentOption: "abapay_khqr", amount: 35 }, BigInt(7));

    const [call] = paywayMocks.createTransaction.mock.calls[0];
    const tranId = paymentDb.create.mock.calls[0][0].data.tranId;
    expect(call.continueSuccessUrl).toBe(
      `https://app.example.com/pay/return?to=book&tranId=${tranId}`,
    );
    expect(call.cancelUrl).toBe(
      `https://app.example.com/pay/return?to=book&tranId=${tranId}&cancelled=1`,
    );
    vi.unstubAllEnvs();
  });

  it("does not double up the slash when the configured app URL has a trailing one", async () => {
    vi.stubEnv("ABA_PAYWAY_CONTINUE_SUCCESS_URL", "https://app.example.com/");
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({
      statusCode: "0",
      message: "ok",
      checkoutQrUrl: "https://qr",
    });

    await createBookingPayment([bookingForPayment()], { paymentOption: "abapay_khqr", amount: 35 }, BigInt(7));

    const [call] = paywayMocks.createTransaction.mock.calls[0];
    expect(call.continueSuccessUrl).toContain(
      "https://app.example.com/pay/return?to=book&tranId=",
    );
    vi.unstubAllEnvs();
  });

  it("opens the checkout with a lifetime matching the booking hold", async () => {
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({
      statusCode: "0",
      message: "ok",
      checkoutQrUrl: "https://qr",
    });

    await createBookingPayment([bookingForPayment()], { paymentOption: "abapay_khqr", amount: 35 }, BigInt(7));

    expect(paywayMocks.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ lifetimeMinutes: BOOKING_PAYMENT_LIFETIME_MINUTES }),
    );
    // The two are currently equal on purpose (no settlement slack) — pinned so
    // raising one without considering the other is a visible decision.
    expect(BOOKING_PAYMENT_LIFETIME_MINUTES).toBe(BOOKING_HOLD_MINUTES);
  });

  it("leaves the row pending, not failed, on an ambiguous PayWay failure", async () => {
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockRejectedValue(
      new PaywayError("PayWay purchase was unreachable", "transport"),
    );

    await expect(
      createBookingPayment([bookingForPayment()], { paymentOption: "abapay_khqr", amount: 35 }, BigInt(7)),
    ).rejects.toBeInstanceOf(PaymentError);

    expect(paymentDb.updateMany).not.toHaveBeenCalled();
  });

  it("marks the row failed only on a definitive PayWay rejection", async () => {
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockRejectedValue(
      new PaywayError("PayWay rejected the transaction", "1", true),
    );

    await expect(
      createBookingPayment([bookingForPayment()], { paymentOption: "abapay_khqr", amount: 35 }, BigInt(7)),
    ).rejects.toBeInstanceOf(PaymentError);

    expect(paymentDb.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(5), status: "pending" },
      data: { status: "failed" },
    });
  });

  /* /pay/open is reached from an ordinary browser — opened OUTSIDE the Mini
   * App, carrying no Telegram session and none of the component state the
   * checkout was created in. A tran_id lookup is the only way it can find the
   * page to send the customer to, so the URL has to be on the row. */
  it("stores ABA's checkout page URL on the row for /pay/open to look up", async () => {
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({
      statusCode: "0",
      message: "ok",
      checkoutQrUrl: "https://checkout-sandbox.payway.com.kh/c/abc123",
    });

    await createBookingPayment([bookingForPayment()], { paymentOption: "abapay_khqr", amount: 35 }, BigInt(7));

    expect(paymentDb.update).toHaveBeenCalledWith({
      where: { id: BigInt(5) },
      data: expect.objectContaining({
        abaCheckoutUrl: "https://checkout-sandbox.payway.com.kh/c/abc123",
      }),
    });
  });

  /* The transaction exists at ABA whether or not our own follow-up write
   * lands. Failing the checkout over the bookkeeping would throw away a
   * payment the customer can still complete from the QR. */
  it("returns the checkout even when storing that URL fails", async () => {
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paymentDb.update.mockRejectedValue(new Error("connection terminated"));
    paywayMocks.createTransaction.mockResolvedValue({
      statusCode: "0",
      message: "ok",
      checkoutQrUrl: "https://checkout-sandbox.payway.com.kh/c/abc123",
    });

    const result = await createBookingPayment(
      [bookingForPayment()],
      { paymentOption: "abapay_khqr", amount: 35 },
      BigInt(7),
    );

    expect(result.checkoutQrUrl).toBe("https://checkout-sandbox.payway.com.kh/c/abc123");
  });

  it("creditsGranted stays null — a booking payment's amount is Payment.amount, not credits", async () => {
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({
      statusCode: "0",
      message: "ok",
      checkoutQrUrl: "https://qr",
    });

    await createBookingPayment([bookingForPayment()], { paymentOption: "abapay_khqr", amount: 35 }, BigInt(7));

    const writeData = paymentDb.create.mock.calls[0][0].data;
    expect(writeData.creditsGranted).toBeNull();
  });

  /* A split booking pays part by credit, so the checkout must be opened for
   * the remainder alone. Charging the full total here would take the credit
   * portion twice — and, because refundAmountForCancellation sums the credit
   * debit and the confirmed payment, would refund more than was ever taken. */
  it("charges the amount it is given, not the booking total", async () => {
    paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
    paymentDb.create.mockResolvedValue({ id: BigInt(5) });
    paywayMocks.createTransaction.mockResolvedValue({
      statusCode: "0",
      message: "ok",
      checkoutQrUrl: "https://checkout-sandbox.payway.com.kh/c/x",
    });

    // total 35, but only 9 is owed to the bank.
    await createBookingPayment(
      [bookingForPayment()],
      { paymentOption: "abapay_khqr", amount: 9 },
      BigInt(7),
    );

    expect(paymentDb.create.mock.calls[0][0].data.amount).toBe(9);
    expect(paywayMocks.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 9 }),
    );
  });
});

describe("expireStaleBookingHolds — a per-booking conditional claim", () => {
  beforeEach(resetMocks);

  it("deletes the booking's BookingSlot rows only when its own claim wins", async () => {
    bookingDb.findMany.mockResolvedValue([{ id: BigInt(11) }]);
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    await expireStaleBookingHolds();

    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(11), status: "pending" },
      data: { status: "failed" },
    });
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({
      where: { bookingId: BigInt(11) },
    });
  });

  it("does nothing to BookingSlot rows when the claim loses the race to settlement", async () => {
    // settlePayment won this booking in the same instant — the sweep's
    // updateMany matches no row, and it must not touch the slots at all.
    bookingDb.findMany.mockResolvedValue([{ id: BigInt(11) }]);
    txBooking.updateMany.mockResolvedValue({ count: 0 });

    await expireStaleBookingHolds();

    expect(txBookingSlot.deleteMany).not.toHaveBeenCalled();
  });

  it("claims each candidate booking in its own transaction", async () => {
    bookingDb.findMany.mockResolvedValue([{ id: BigInt(11) }, { id: BigInt(12) }]);
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    await expireStaleBookingHolds();

    expect(transactionMock).toHaveBeenCalledTimes(2);
  });

  // I1: an abandoned hold used to leave its CouponRedemption row active
  // forever — cancelBooking deactivates the redemption on an explicit
  // cancel, but the sweep didn't, so a usePerUser: 1 code applied to a
  // booking that never got paid was burned permanently.
  it("deactivates the expired booking's coupon redemptions only when its own claim wins", async () => {
    bookingDb.findMany.mockResolvedValue([{ id: BigInt(11) }]);
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    await expireStaleBookingHolds();

    expect(txCouponRedemption.updateMany).toHaveBeenCalledWith({
      where: { bookingId: BigInt(11) },
      data: { isActive: false },
    });
  });

  it("does not touch coupon redemptions when the claim loses the race to settlement", async () => {
    bookingDb.findMany.mockResolvedValue([{ id: BigInt(11) }]);
    txBooking.updateMany.mockResolvedValue({ count: 0 });

    await expireStaleBookingHolds();

    expect(txCouponRedemption.updateMany).not.toHaveBeenCalled();
  });

  it("only sweeps pending bookings older than the hold", async () => {
    bookingDb.findMany.mockResolvedValue([]);
    const before = Date.now();

    await expireStaleBookingHolds();

    expect(bookingDb.findMany).toHaveBeenCalledWith({
      where: { status: "pending", createdAt: { lt: expect.any(Date) } },
      select: { id: true },
    });
    // The cutoff is BOOKING_HOLD_MINUTES before now.
    const cutoff = bookingDb.findMany.mock.calls[0][0].where.createdAt.lt as Date;
    const holdMs = BOOKING_HOLD_MINUTES * 60_000;
    expect(cutoff.getTime()).toBeGreaterThanOrEqual(before - holdMs);
    expect(cutoff.getTime()).toBeLessThanOrEqual(Date.now() - holdMs);
  });
});

describe("listOpenBookingPaymentForCustomer — scoped to customerId", () => {
  beforeEach(resetMocks);

  it("constrains the lookup to the given customer, purpose and a still-payable status", async () => {
    paymentDb.findFirst.mockResolvedValue(null);

    await listOpenBookingPaymentForCustomer(BigInt(7));

    expect(paymentDb.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          customerId: BigInt(7),
          purpose: "booking",
          status: "pending",
          expiresAt: { gt: expect.any(Date) },
          createdAt: { gte: expect.any(Date) },
        },
        orderBy: { createdAt: "desc" },
      }),
    );
  });

  // The resume prompt is an offer to go and PAY. Once the checkout's lifetime
  // has run out that offer is a dead end in three separate ways: PayWay has
  // closed the checkout, so /pay/open leads nowhere; expireStaleBookingHolds
  // has marked the booking expired and deleted its BookingSlot rows, so the
  // court is gone; and the confirming screen would simply sit through its
  // grace window and resolve to "couldn't confirm". Offering it anyway spends
  // a tap and a minute of the customer's time to arrive nowhere.
  //
  // This narrows only what the UI SURFACES. The row is untouched and stays
  // exactly as claimable as before (`claimableStatesFor` still lists expired),
  // so a payment that really did land late is still settled by the push-back
  // webhook and still reaches the customer as credit — the same distinction
  // RESUMABLE_BOOKING_PAYMENT_MAX_AGE_MINUTES already draws between "not
  // holding someone hostage in the UI" and "abandoning the money".
  it("never offers an expired payment to resume", async () => {
    paymentDb.findFirst.mockResolvedValue(null);

    await listOpenBookingPaymentForCustomer(BigInt(7));

    const { where } = paymentDb.findFirst.mock.calls[0][0];
    expect(where.status).toBe("pending");
    // Not `{ in: [...] }` with expired smuggled back in.
    expect(JSON.stringify(where.status)).not.toMatch(/expired/);
  });

  // expireStalePayments only runs opportunistically, so a row can be past its
  // expiresAt while still reading `pending`. Filtering on status alone would
  // offer exactly those — the most recently lapsed ones, which is the case
  // this change is about.
  it("excludes a pending row that is already past its expiry", async () => {
    paymentDb.findFirst.mockResolvedValue(null);
    const before = Date.now();

    await listOpenBookingPaymentForCustomer(BigInt(7));

    const cutoff = paymentDb.findFirst.mock.calls[0][0].where.expiresAt.gt as Date;
    expect(cutoff).toBeInstanceOf(Date);
    expect(cutoff.getTime()).toBeGreaterThan(before - 5000);
    expect(cutoff.getTime()).toBeLessThan(before + 5000);
  });

  // C3: a stuck payment (the Payment row exists but createTransaction never
  // reached ABA — a gateway blip) used to hijack /book forever, offered again
  // on every mount with no way out. Bounding how far back this lookup offers
  // a resume is the fix's third layer — the row itself stays untouched and
  // settleable, only the UI's willingness to surface it is bounded.
  it("only offers a payment created within RESUMABLE_BOOKING_PAYMENT_MAX_AGE_MINUTES", async () => {
    paymentDb.findFirst.mockResolvedValue(null);
    const before = Date.now();

    await listOpenBookingPaymentForCustomer(BigInt(7));

    const call = paymentDb.findFirst.mock.calls[0][0];
    const cutoff = call.where.createdAt.gte as Date;
    expect(cutoff).toBeInstanceOf(Date);
    const expectedCutoffMs = before - RESUMABLE_BOOKING_PAYMENT_MAX_AGE_MINUTES * 60_000;
    // Allow generous slack either side for the time the test itself takes.
    expect(cutoff.getTime()).toBeGreaterThan(expectedCutoffMs - 5000);
    expect(cutoff.getTime()).toBeLessThan(expectedCutoffMs + 5000);
  });
});

describe("listOpenTopupForCustomer — scoped to customerId", () => {
  beforeEach(resetMocks);

  it("constrains the lookup to the given customer, alongside purpose and status", async () => {
    // Round-2 review (R4): mutation testing found that deleting `customerId`
    // from this where clause passes every other test in the suite — the
    // route test (app/api/customer/payments/open/route.test.ts) mocks this
    // helper outright, so nothing else here exercised its actual query.
    // Without this constraint, any signed-in customer could resume ANY
    // other customer's open top-up via GET /api/customer/payments/open —
    // scan its QR/deeplink state or, worse, have its poll settle and credit
    // to the wrong account. Asserting the exact `where` shape (not just
    // "was called") is what makes deleting `customerId` fail this test.
    paymentDb.findFirst.mockResolvedValue(null);

    await listOpenTopupForCustomer(BigInt(7));

    expect(paymentDb.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        customerId: BigInt(7),
        purpose: "topup",
        status: { in: ["pending", "expired"] },
      }),
      orderBy: { createdAt: "desc" },
    });
  });

  /* Resume must stop exactly when the confirming card gives up: 60 s
   * (EXPIRED_GRACE_MS) after the checkout expires. The first cut bounded it
   * by age instead (10 min from creation), so after the card closed itself,
   * leaving My Bookings and coming back resumed the same unpaid top-up and
   * it spun again (on-device, 2026-09-24). Keyed on `expiresAt`, not status:
   * a lapsed row may still read `pending` until the next expiry sweep. */
  it("only resumes a top-up until RESUMABLE_TOPUP_GRACE_MS after it expires", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-24T09:25:00.000Z"));
    paymentDb.findFirst.mockResolvedValue(null);

    await listOpenTopupForCustomer(BigInt(7));

    const where = paymentDb.findFirst.mock.calls[0][0].where;
    expect(where.expiresAt).toEqual({
      gte: new Date(Date.parse("2026-09-24T09:25:00.000Z") - RESUMABLE_TOPUP_GRACE_MS),
    });
    expect(where.createdAt).toBeUndefined();
    vi.useRealTimers();
  });

  it("stops resuming at the same moment the confirming card gives up", async () => {
    const { EXPIRED_GRACE_MS } = await import("@/app/(mini-app)/_lib/payment-poll");
    expect(RESUMABLE_TOPUP_GRACE_MS).toBe(EXPIRED_GRACE_MS);
  });
});

/* The Telegram confirmation is sent from settlePayment — both the poll and
 * the ABA push-back come through here — but only by the call that WON the
 * claim and confirmed a booking. The losing caller and every later poll also
 * report settledAs "booking" (already-settled path), so gating on that alone
 * would message the customer again on each poll. */
describe("settlePayment — Telegram booking confirmation", () => {
  beforeEach(() => {
    resetMocks();
    notifyMock.mockReset();
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0, apv: "APV1", total: 20, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
  });

  it("notifies once when this call confirms a booking", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9) }),
    );
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBe("booking");
    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(notifyMock).toHaveBeenCalledWith(BigInt(9));
    expect(notifyModifiedMock).not.toHaveBeenCalled();
  });

  it("does not notify when another caller already settled it", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9) }),
    );
    txPayment.updateMany.mockResolvedValue({ count: 0 });
    // The lost claim re-reads the row: the other caller already confirmed it
    // and the booking — which is exactly when this path also says "booking".
    txPayment.findUniqueOrThrow.mockResolvedValue({
      ...basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9) }),
      status: "confirmed",
    });

    const result = await settlePayment("TP-1");

    expect(result.settled).toBe(false);
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it("does not notify when the customer was credited instead of booked", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9) }),
    );
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 0 });

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBe("credit");
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it("does not send the booking confirmation for a top-up", async () => {
    paymentDb.findUnique.mockResolvedValue(basePayment());
    txPayment.updateMany.mockResolvedValue({ count: 1 });

    await settlePayment("TP-1");

    expect(notifyMock).not.toHaveBeenCalled();
  });
});

/* TOP-UP SUCCESSFUL (2026-09-29): the same won-the-claim rule as the booking
 * confirmation, so the poll and the push-back never both message the customer. */
describe("settlePayment — Telegram top-up notice", () => {
  beforeEach(() => {
    resetMocks();
    topUpNotifyMock.mockReset();
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0, apv: "APV1", total: 20, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
  });

  it("notifies once when this call settles the top-up", async () => {
    const payment = basePayment();
    paymentDb.findUnique.mockResolvedValue(payment);
    txPayment.updateMany.mockResolvedValue({ count: 1 });

    const result = await settlePayment("TP-1");

    expect(result.settledAs).toBe("topup");
    expect(topUpNotifyMock).toHaveBeenCalledTimes(1);
    expect(topUpNotifyMock).toHaveBeenCalledWith(payment.id);
  });

  it("does not notify when another caller already settled it", async () => {
    paymentDb.findUnique.mockResolvedValue(basePayment());
    txPayment.updateMany.mockResolvedValue({ count: 0 });
    txPayment.findUniqueOrThrow.mockResolvedValue({ ...basePayment(), status: "confirmed" });

    const result = await settlePayment("TP-1");

    expect(result.settled).toBe(false);
    expect(topUpNotifyMock).not.toHaveBeenCalled();
  });

  it("does not notify for a booking payment", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9) }),
    );
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    await settlePayment("TP-1");

    expect(topUpNotifyMock).not.toHaveBeenCalled();
  });
});

// 2026-10-06: the confirming screen's back button releases the court now.
describe("abandonCheckout", () => {
  beforeEach(resetMocks);

  const bookingPayment = (over: Record<string, unknown> = {}) =>
    basePayment({ purpose: "booking", bookingId: BigInt(55), creditsGranted: null, ...over });

  it("releases an unpaid checkout: payment expired, booking failed, slots freed, coupon handed back", async () => {
    paymentDb.findUnique.mockResolvedValue(bookingPayment());
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 2, total: 20, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "pending", isApproved: false });
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    const result = await abandonCheckout("TP-1", BigInt(7));

    expect(result).toEqual({ outcome: "released" });
    expect(txPayment.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(1), status: { in: ["pending", "expired"] } },
      data: { status: "expired" },
    });
    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(55), status: "pending" },
      data: { status: "failed" },
    });
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: BigInt(55) } });
    expect(txCouponRedemption.updateMany).toHaveBeenCalledWith({
      where: { bookingId: BigInt(55) },
      data: { isActive: false },
    });
  });

  it("releases anyway when ABA can't be reached — late money still becomes credit", async () => {
    paymentDb.findUnique.mockResolvedValue(bookingPayment());
    paywayMocks.checkTransaction.mockRejectedValue(new Error("unreachable"));
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await abandonCheckout("TP-1", BigInt(7))).toEqual({ outcome: "released" });
  });

  it("reports 'unchanged' when the booking was no longer pending", async () => {
    paymentDb.findUnique.mockResolvedValue(bookingPayment({ status: "confirmed" }));
    txPayment.updateMany.mockResolvedValue({ count: 0 });
    txBooking.updateMany.mockResolvedValue({ count: 0 });

    expect(await abandonCheckout("TP-1", BigInt(7))).toEqual({ outcome: "unchanged" });
    expect(paywayMocks.checkTransaction).not.toHaveBeenCalled();
    expect(txBookingSlot.deleteMany).not.toHaveBeenCalled();
  });

  it("refuses someone else's payment as not found", async () => {
    paymentDb.findUnique.mockResolvedValue(bookingPayment({ customerId: BigInt(99) }));
    await expect(abandonCheckout("TP-1", BigInt(7))).rejects.toMatchObject({ status: 404 });
  });

  it("ends an unpaid top-up: expired, and pulled out of the resume window", async () => {
    paymentDb.findUnique.mockResolvedValue(basePayment());
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 2, total: 20, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "pending", isApproved: false });
    txPayment.updateMany.mockResolvedValue({ count: 1 });

    expect(await abandonCheckout("TP-1", BigInt(7))).toEqual({ outcome: "released" });
    const { data } = txPayment.updateMany.mock.calls[0][0];
    expect(data.status).toBe("expired");
    expect(data.expiresAt.getTime()).toBeLessThan(Date.now() - RESUMABLE_TOPUP_GRACE_MS);
    expect(txBooking.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a left-over payment of any other purpose", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "modification", bookingId: BigInt(55), creditsGranted: null }),
    );

    await expect(abandonCheckout("TP-1", BigInt(7))).rejects.toMatchObject({ status: 404 });
    expect(transactionMock).not.toHaveBeenCalled();
  });
});

/* Modify v2, Task 5: a change that costs more, paid by KHQR. The checkout's
 * booking is the NEW version (pending, holding only the extra hours); the
 * hours it shares with the old version ride on the payment's attributes
 * until the money lands. */
describe("settlePayment — a booking change paid by KHQR", () => {
  const OLD_ID = BigInt(10);
  const NEW_ID = BigInt(11);
  const DAY = new Date("2026-11-15T00:00:00.000Z");
  const sharedSlots = [
    { courtSlotId: "50", courtId: "2", slotDate: "2026-11-15", hour: "17:00", rate: 40, amount: 20, trainerId: null },
    { courtSlotId: "50", courtId: "2", slotDate: "2026-11-15", hour: "17:30", rate: 40, amount: 20, trainerId: null },
  ];

  function mockApprovedChange(attributes: unknown = { modify: { sharedSlots } }) {
    // The snapshot a change checkout writes: courtTotal = amount = the
    // difference, so promisedCredit is 0.
    paymentDb.findUnique.mockResolvedValue(
      basePayment({
        purpose: "booking", creditsGranted: null, bookingId: NEW_ID,
        amount: 50, courtTotal: 50, discountTotal: 0, attributes,
      }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0, apv: "APV1", total: 50, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    // One row answers every read of the new version: settle's
    // referenceBookingId check and settleModificationTx's — and its read of
    // the old version's discount (the same 5, so the redemption moves by 0).
    txBooking.findUniqueOrThrow.mockResolvedValue({
      referenceBookingId: OLD_ID,
      modifiedCount: 1,
      discountTotal: 5,
      couponId: BigInt(3),
      customerId: BigInt(7),
    });
    // The old version's slots (read by the shared-hour check and by finalize,
    // which keeps them as the old row's previous_session).
    txBookingSlot.findMany.mockResolvedValue([
      { courtId: BigInt(2), slotDate: DAY, hour: new Date("1970-01-01T17:00:00.000Z"), court: { code: "A2" } },
      { courtId: BigInt(2), slotDate: DAY, hour: new Date("1970-01-01T17:30:00.000Z"), court: { code: "A2" } },
    ]);
    txBookingSlot.deleteMany.mockResolvedValue({ count: 2 });
    txBookingSlot.createMany.mockResolvedValue({ count: 2 });
    txCouponRedemption.updateMany.mockResolvedValue({ count: 1 });
    txCouponRedemption.create.mockResolvedValue({});
  }

  beforeEach(() => {
    resetMocks();
    notifyMock.mockReset();
    notifyModifiedMock.mockReset();
    // Some tests queue one-off claim results; never let one leak into the next.
    txBooking.updateMany.mockReset();
  });

  it("settle applies the change: new pending->paid, old -> modified, old slots freed, shared slots in, coupon moved", async () => {
    mockApprovedChange();

    const result = await settlePayment("TP-1");

    expect(result).toEqual({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "booking",
      creditedReason: null,
    });
    // 1. the new version claimed pending -> paid
    expect(txBooking.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: { in: [NEW_ID] }, status: "pending" },
      data: { status: "paid" },
    });
    // 2. the old version retired, on the version this change was priced from
    expect(txBooking.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: OLD_ID, status: "paid", modifiedCount: 0 },
      data: {
        status: "cancelled",
        previousSession: { courtId: "2", courtCode: "A2", date: "2026-11-15", hours: ["17:00", "17:30"] },
      },
    });
    expect(txBooking.updateMany).toHaveBeenCalledTimes(2);
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: OLD_ID } });
    // 3. the shared hours, at the new price, on the new version
    expect(txBookingSlot.createMany).toHaveBeenCalledWith({
      data: [
        { bookingId: NEW_ID, courtSlotId: BigInt(50), courtId: BigInt(2), slotDate: DAY, hour: new Date("1970-01-01T17:00:00.000Z"), rate: 40, amount: 20, trainerId: null },
        { bookingId: NEW_ID, courtSlotId: BigInt(50), courtId: BigInt(2), slotDate: DAY, hour: new Date("1970-01-01T17:30:00.000Z"), rate: 40, amount: 20, trainerId: null },
      ],
    });
    // 4. the voucher's active redemption moved (no new use counted), by the
    //    change in this booking's discount (5 -> 5)
    expect(txCouponRedemption.updateMany).toHaveBeenCalledWith({
      where: { bookingId: OLD_ID, isActive: true },
      data: { bookingId: NEW_ID, discountAmount: { increment: 0 } },
    });
    expect(txCouponRedemption.create).not.toHaveBeenCalled();
    // A change payment is never a credit split, and no ledger row is written.
    expect(txCustomer.updateMany).not.toHaveBeenCalled();
    expect(topUpMock).not.toHaveBeenCalled();
    // The "booking modified" notice goes out for the new version; the plain confirmation does not.
    expect(notifyModifiedMock).toHaveBeenCalledTimes(1);
    expect(notifyModifiedMock).toHaveBeenCalledWith(NEW_ID);
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it("never takes the split-credit debit for a change, even with a stale snapshot", async () => {
    mockApprovedChange();
    // A snapshot that would look like a $30 credit promise to promisedCredit.
    paymentDb.findUnique.mockResolvedValue(
      basePayment({
        purpose: "booking", creditsGranted: null, bookingId: NEW_ID,
        amount: 50, courtTotal: 80, discountTotal: 0, attributes: { modify: { sharedSlots } },
      }),
    );
    const result = await settlePayment("TP-1");
    expect(result.settledAs).toBe("booking");
    expect(txCustomer.updateMany).not.toHaveBeenCalled();
  });

  it("old booking no longer paid at settle -> new row released, payment to credit", async () => {
    mockApprovedChange();
    // The claim on the old version: first call (new pending->paid) wins, the
    // old version's claim matches nothing, later calls are the revert/release.
    txBooking.updateMany
      .mockResolvedValueOnce({ count: 1 }) // new pending -> paid
      .mockResolvedValueOnce({ count: 0 }) // old paid -> modified: lost
      .mockResolvedValue({ count: 1 });

    const result = await settlePayment("TP-1");

    expect(result).toEqual({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "credit",
      creditedReason: null,
    });
    expect(txBooking.updateMany).toHaveBeenNthCalledWith(3, {
      where: { id: NEW_ID, status: "paid" },
      data: { status: "pending" },
    });
    expect(txBooking.updateMany).toHaveBeenNthCalledWith(4, {
      where: { id: NEW_ID, status: "pending" },
      data: { status: "failed" },
    });
    // Only the new version's (extra) slots are freed; the shared ones never went in.
    expect(txBookingSlot.deleteMany).toHaveBeenCalledTimes(1);
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: NEW_ID } });
    expect(txBookingSlot.createMany).not.toHaveBeenCalled();
    expect(txCouponRedemption.create).not.toHaveBeenCalled();
    expect(topUpMock).toHaveBeenCalledWith(expect.anything(), BigInt(7), 50, {
      action: CREDITED_ACTION_NOTHING_TO_APPLY,
      paymentId: BigInt(1),
    });
    expect(notifyMock).not.toHaveBeenCalled();
    expect(notifyModifiedMock).not.toHaveBeenCalled();
  });

  it("a shared hour the old booking lost -> credit, the old version untouched", async () => {
    mockApprovedChange();
    txBookingSlot.findMany.mockResolvedValue([]);
    const result = await settlePayment("TP-1");
    expect(result.settledAs).toBe("credit");
    // new claim, revert, release — never a write on the old id
    for (const [args] of txBooking.updateMany.mock.calls) {
      expect([NEW_ID, { in: [NEW_ID] }]).toContainEqual(args.where.id);
    }
    expect(topUpMock).toHaveBeenCalledTimes(1);
  });

  it("malformed attributes: the whole settlement rolls back (payment stays claimable)", async () => {
    mockApprovedChange({ modify: { sharedSlots: "nope" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(settlePayment("TP-1")).rejects.toThrow();
    expect(topUpMock).not.toHaveBeenCalled();
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it("keeps the change record on the payment when PayWay's detail is stored", async () => {
    mockApprovedChange();
    paywayMocks.getTransactionDetail.mockResolvedValue({ apv: "APV1", payer: "x" });
    await settlePayment("TP-1");
    expect(txPayment.updateMany.mock.calls[0][0].data.attributes).toEqual({
      apv: "APV1",
      payer: "x",
      modify: { sharedSlots },
    });
  });

  it("a plain booking's attributes are still just PayWay's detail", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: BigInt(9) }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0, apv: "APV1", total: 20, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue({ apv: "APV1" });
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    await settlePayment("TP-1");
    expect(txPayment.updateMany.mock.calls[0][0].data.attributes).toEqual({ apv: "APV1" });
    expect(notifyMock).toHaveBeenCalledWith(BigInt(9));
  });

  it("a late payment after the hold lapsed: credited, the old version never touched", async () => {
    mockApprovedChange();
    txBooking.updateMany.mockResolvedValue({ count: 0 }); // new row already failed
    const result = await settlePayment("TP-1");
    expect(result).toMatchObject({ settledAs: "credit", creditedReason: "hold-expired" });
    expect(txBooking.updateMany).toHaveBeenCalledTimes(1);
    expect(txBooking.findUniqueOrThrow).not.toHaveBeenCalled();
    expect(txBookingSlot.deleteMany).not.toHaveBeenCalled();
  });
});

describe("a booking change's checkout: abandon and timeout", () => {
  const NEW_ID = BigInt(11);
  const OLD_ID = BigInt(10);
  beforeEach(resetMocks);

  it("abandon: new row failed, its extra slots freed, old untouched", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null, bookingId: NEW_ID, attributes: { modify: { sharedSlots: [] } } }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 2, total: 20, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "pending", isApproved: false });
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    expect(await abandonCheckout("TP-1", BigInt(7))).toEqual({ outcome: "released" });
    expect(txBooking.updateMany).toHaveBeenCalledTimes(1);
    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: NEW_ID, status: "pending" },
      data: { status: "failed" },
    });
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: NEW_ID } });
    const touched = [
      ...txBooking.updateMany.mock.calls,
      ...txBookingSlot.deleteMany.mock.calls,
      ...txCouponRedemption.updateMany.mock.calls,
    ].map(([args]) => args.where.id ?? args.where.bookingId);
    expect(touched).not.toContainEqual(OLD_ID);
  });

  it("timeout sweep: same — only the new pending row is released", async () => {
    bookingDb.findMany.mockResolvedValue([{ id: NEW_ID }]);
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    await expireStaleBookingHolds();
    expect(txBooking.updateMany).toHaveBeenCalledTimes(1);
    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: NEW_ID, status: "pending" },
      data: { status: "failed" },
    });
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: NEW_ID } });
    expect(txCouponRedemption.updateMany).toHaveBeenCalledWith({
      where: { bookingId: NEW_ID }, data: { isActive: false },
    });
  });
});

describe("releaseBookingHold — a checkout that never opened", () => {
  beforeEach(resetMocks);

  it("expires the booking's pending payment and releases the hold, in one transaction", async () => {
    txPayment.updateMany.mockResolvedValue({ count: 1 });
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    expect(await releaseBookingHold(BigInt(11))).toBe(true);
    expect(transactionMock).toHaveBeenCalledTimes(1);
    // `expired`, not `failed`: still claimable, so money that lands anyway
    // is settled as credit.
    expect(txPayment.updateMany).toHaveBeenCalledWith({
      where: { bookingId: BigInt(11), purpose: "booking", status: "pending" },
      data: { status: "expired" },
    });
    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(11), status: "pending" },
      data: { status: "failed" },
    });
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: BigInt(11) } });
  });

  it("does nothing more when the booking was no longer pending", async () => {
    txPayment.updateMany.mockResolvedValue({ count: 0 });
    txBooking.updateMany.mockResolvedValue({ count: 0 });
    expect(await releaseBookingHold(BigInt(11))).toBe(false);
    expect(txBookingSlot.deleteMany).not.toHaveBeenCalled();
  });
});

// 2026-12-04 multi-court: one KHQR payment pays for one booking per court.
// payment_bookings holds which bookings, and how much of the payment each one
// takes (allocate_amount).
describe("one payment, many bookings (multi-court)", () => {
  const B601 = BigInt(601);
  const B602 = BigInt(602);
  const twoCourts = () => [
    { id: B601, subTotal: 24, discountTotal: 0, total: 24 },
    { id: B602, subTotal: 24, discountTotal: 0, total: 24 },
  ];

  function mockApproved(amount: number, overrides: Record<string, unknown> = {}) {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({
        purpose: "booking", creditsGranted: null, bookingId: B601,
        amount, courtTotal: amount, discountTotal: 0, ...overrides,
      }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0, apv: "APV1", total: amount, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    paywayMocks.getTransactionDetail.mockResolvedValue(null);
    txPayment.updateMany.mockResolvedValue({ count: 1 });
  }

  beforeEach(() => {
    resetMocks();
    notifyMock.mockReset();
    notifyModifiedMock.mockReset();
    txBooking.updateMany.mockReset();
  });

  describe("createBookingPayment", () => {
    beforeEach(() => {
      paymentMethodDb.findUnique.mockResolvedValue({ id: BigInt(2) });
      paymentDb.create.mockResolvedValue({ id: BigInt(5) });
      paywayMocks.createTransaction.mockResolvedValue({ qrString: "qr" });
    });

    it("writes one payment on the first booking, with a payment_bookings row per booking", async () => {
      await createBookingPayment(twoCourts(), { paymentOption: "abapay_khqr", amount: 48 }, BigInt(7));

      const data = paymentDb.create.mock.calls[0][0].data;
      expect(data).toEqual(
        expect.objectContaining({ bookingId: B601, courtTotal: 48, discountTotal: 0, amount: 48 }),
      );
      expect(data.paymentBookings).toEqual({
        create: [
          { bookingId: B601, allocateAmount: 24 },
          { bookingId: B602, allocateAmount: 24 },
        ],
      });
    });

    it("allocates the whole charged amount to a lone booking (split or change difference)", async () => {
      // A split booking charges the bank part only: $35 booking, $9 by ABA.
      await createBookingPayment(
        [{ id: BigInt(9), subTotal: 40, discountTotal: 5, total: 35 }],
        { paymentOption: "abapay_khqr", amount: 9 },
        BigInt(7),
      );

      expect(paymentDb.create.mock.calls[0][0].data.paymentBookings).toEqual({
        create: [{ bookingId: BigInt(9), allocateAmount: 9 }],
      });
    });

    it("refuses to open a checkout whose bookings don't add up to the amount", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});

      await expect(
        createBookingPayment(twoCourts(), { paymentOption: "abapay_khqr", amount: 47.99 }, BigInt(7)),
      ).rejects.toMatchObject({ status: 500 });
      expect(paymentDb.create).not.toHaveBeenCalled();
      expect(paywayMocks.createTransaction).not.toHaveBeenCalled();
    });
  });

  // 2026-12-16: an unpaid checkout must not use up numbers.
  describe("numbers are given when the payment lands", () => {
    const conflict = () =>
      Object.assign(new Error("Unique constraint failed"), {
        code: "P2002",
        meta: { target: ["no", "modified_count"] },
      });

    beforeEach(() => {
      mockApproved(48);
      txPaymentBooking.findMany.mockResolvedValue([{ bookingId: B601 }, { bookingId: B602 }]);
      txBooking.updateMany.mockResolvedValue({ count: 2 });
      txBooking.findMany.mockResolvedValue([{ id: B601 }, { id: B602 }]);
      txBooking.update.mockReset();
      txBooking.update.mockResolvedValue({});
      txQueryRaw.mockResolvedValue([{ n: BigInt(938) }]);
    });

    it("gives each booking the next number, in court order", async () => {
      await settlePayment("TP-1");

      expect(txBooking.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: { in: [B601, B602] }, no: null } }),
      );
      expect(txBooking.update.mock.calls.map((c) => c[0])).toEqual([
        { where: { id: B601 }, data: { no: "GSC-0939" } },
        { where: { id: B602 }, data: { no: "GSC-0940" } },
      ]);
    });

    it("gives none when the hold lapsed and the money became credit", async () => {
      txBooking.updateMany.mockResolvedValue({ count: 0 });

      const result = await settlePayment("TP-1");

      expect(result.settledAs).toBe("credit");
      expect(txBooking.update).not.toHaveBeenCalled();
    });

    it("runs the settlement again when another booking took the number first", async () => {
      txBooking.update.mockRejectedValueOnce(conflict());
      txQueryRaw
        .mockResolvedValueOnce([{ n: BigInt(938) }])
        .mockResolvedValueOnce([{ n: BigInt(939) }]);

      const result = await settlePayment("TP-1");

      expect(transactionMock).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({ settled: true, settledAs: "booking" });
      expect(txBooking.update.mock.calls.slice(1).map((c) => c[0].data.no)).toEqual([
        "GSC-0940",
        "GSC-0941",
      ]);
      expect(notifyMock).toHaveBeenCalledTimes(2);
    });
  });

  it("settle claims every booking in one update and notifies each, in order", async () => {
    mockApproved(48);
    txPaymentBooking.findMany.mockResolvedValue([{ bookingId: B601 }, { bookingId: B602 }]);
    txBooking.updateMany.mockResolvedValue({ count: 2 });

    const result = await settlePayment("TP-1");

    expect(txPaymentBooking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { paymentId: BigInt(1) }, orderBy: { bookingId: "asc" } }),
    );
    expect(txBooking.updateMany).toHaveBeenCalledTimes(1);
    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [B601, B602] }, status: "pending" },
      data: { status: "paid" },
    });
    expect(result).toEqual({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "booking",
      creditedReason: null,
    });
    expect(topUpMock).not.toHaveBeenCalled();
    expect(notifyMock.mock.calls).toEqual([[B601], [B602]]);
  });

  it("a partial claim (1 of 2) puts it back, releases both, and credits the whole payment", async () => {
    mockApproved(48);
    txPaymentBooking.findMany.mockResolvedValue([{ bookingId: B601 }, { bookingId: B602 }]);
    txBooking.updateMany
      .mockResolvedValueOnce({ count: 1 }) // the claim: the sweep took 602 first
      .mockResolvedValueOnce({ count: 1 }) // 601 back to pending
      .mockResolvedValueOnce({ count: 1 }) // 601 released
      .mockResolvedValueOnce({ count: 0 }); // 602 already released by the sweep

    const result = await settlePayment("TP-1");

    expect(txBooking.updateMany.mock.calls.map((c) => c[0])).toEqual([
      { where: { id: { in: [B601, B602] }, status: "pending" }, data: { status: "paid" } },
      { where: { id: { in: [B601, B602] }, status: "paid" }, data: { status: "pending" } },
      { where: { id: B601, status: "pending" }, data: { status: "failed" } },
      { where: { id: B602, status: "pending" }, data: { status: "failed" } },
    ]);
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: B601 } });
    expect(topUpMock).toHaveBeenCalledTimes(1);
    expect(topUpMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(7),
      48,
      expect.objectContaining({ action: CREDITED_ACTION_HOLD_EXPIRED }),
    );
    expect(result).toEqual({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "credit",
      creditedReason: "hold-expired",
    });
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it("a one-court payment with its single backfilled row settles exactly as before", async () => {
    mockApproved(20, { bookingId: BigInt(9) });
    txPaymentBooking.findMany.mockResolvedValue([{ bookingId: BigInt(9) }]);
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    const result = await settlePayment("TP-1");

    expect(txBooking.updateMany).toHaveBeenCalledTimes(1);
    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [BigInt(9)] }, status: "pending" },
      data: { status: "paid" },
    });
    expect(result.settledAs).toBe("booking");
    expect(topUpMock).not.toHaveBeenCalled();
    expect(notifyMock.mock.calls).toEqual([[BigInt(9)]]);
  });

  it("falls back to the payment's own booking when it has no payment_bookings row", async () => {
    mockApproved(20, { bookingId: BigInt(9) });
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    const result = await settlePayment("TP-1");

    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [BigInt(9)] }, status: "pending" },
      data: { status: "paid" },
    });
    expect(result.settledAs).toBe("booking");
    expect(notifyMock.mock.calls).toEqual([[BigInt(9)]]);
  });

  it("a change payment (one booking, referenceBookingId set) still takes the modification branch", async () => {
    mockApproved(50, { bookingId: BigInt(11), attributes: { modify: { sharedSlots: [] } } });
    txPaymentBooking.findMany.mockResolvedValue([{ bookingId: BigInt(11) }]);
    txBooking.updateMany.mockResolvedValue({ count: 1 });
    txBooking.findUniqueOrThrow.mockResolvedValue({
      referenceBookingId: BigInt(10),
      modifiedCount: 1,
      discountTotal: 0,
      couponId: null,
      customerId: BigInt(7),
    });
    txBookingSlot.findMany.mockResolvedValue([]);
    txBookingSlot.deleteMany.mockResolvedValue({ count: 0 });
    txBookingSlot.createMany.mockResolvedValue({ count: 0 });

    const result = await settlePayment("TP-1");

    expect(txBooking.findUniqueOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: BigInt(11) } }),
    );
    expect(result.settledAs).toBe("booking");
    expect(notifyModifiedMock).toHaveBeenCalledWith(BigInt(11));
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it("abandon releases every booking on the payment", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", bookingId: B601, creditsGranted: null, amount: 48 }),
    );
    paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 2, total: 48, raw: {} });
    paywayMocks.mapStatusCode.mockReturnValue({ status: "pending", isApproved: false });
    txPaymentBooking.findMany.mockResolvedValue([{ bookingId: B601 }, { bookingId: B602 }]);
    txBooking.updateMany.mockResolvedValue({ count: 1 });

    const result = await abandonCheckout("TP-1", BigInt(7));

    expect(result).toEqual({ outcome: "released" });
    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: B601, status: "pending" },
      data: { status: "failed" },
    });
    expect(txBooking.updateMany).toHaveBeenCalledWith({
      where: { id: B602, status: "pending" },
      data: { status: "failed" },
    });
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: B601 } });
    expect(txBookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: B602 } });
  });
});
