import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaywayError } from "@/lib/payments/payway";

// Hand-rolled stand-ins for the Prisma client and the PayWay wire client,
// following the same fakeTx pattern as lib/core/customers.test.ts — the
// money path in settlePayment/createTopupPayment is pure decision logic
// wired to two I/O boundaries (Prisma, PayWay), and both are mockable
// without needing a real database or network call.
const { paymentDb, creditPackageDb, paymentMethodDb, txPayment, transactionMock, paywayMocks, topUpMock } =
  vi.hoisted(() => {
    const paymentDb = {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    };
    const creditPackageDb = { findFirst: vi.fn() };
    const paymentMethodDb = { findUnique: vi.fn() };
    // The tx object handed to the $transaction callback — deliberately a
    // separate mock from paymentDb, since real Prisma hands the callback a
    // distinct transaction client.
    const txPayment = { updateMany: vi.fn(), findUniqueOrThrow: vi.fn() };
    const transactionMock = vi.fn(async (cb: (tx: unknown) => unknown) =>
      cb({ payment: txPayment }),
    );
    const paywayMocks = {
      checkTransaction: vi.fn(),
      getTransactionDetail: vi.fn(),
      createTransaction: vi.fn(),
      generateTranId: vi.fn(() => "TP-260915-TESTMOCK"),
      mapStatusCode: vi.fn(),
    };
    const topUpMock = vi.fn();
    return {
      paymentDb,
      creditPackageDb,
      paymentMethodDb,
      txPayment,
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

vi.mock("@/lib/core/customers", () => ({ topUpCustomerCreditTx: topUpMock }));

const {
  amountsAgree,
  claimableStatesFor,
  createTopupPayment,
  listOpenTopupForCustomer,
  settlePayment,
  PaymentError,
} = await import("./payments");

function resetMocks() {
  vi.clearAllMocks();
  transactionMock.mockImplementation(async (cb: (tx: unknown) => unknown) =>
    cb({ payment: txPayment }),
  );
  paywayMocks.generateTranId.mockReturnValue("TP-260915-TESTMOCK");
}

function basePayment(overrides: Record<string, unknown> = {}) {
  return {
    id: BigInt(1),
    tranId: "TP-1",
    purpose: "topup",
    status: "pending",
    amount: 20,
    creditsGranted: 100,
    customerId: BigInt(7),
    ...overrides,
  };
}

describe("claimableStatesFor", () => {
  it("lets an expired top-up still settle", () => {
    // The customer's money left their account. Our 15-minute timer lapsing is
    // our problem, not theirs — they get the credits they paid for.
    expect(claimableStatesFor("topup")).toEqual(["pending", "expired"]);
  });

  it("refuses to settle an expired booking payment", () => {
    // The slots were released when the hold lapsed and may already belong to
    // someone else. Confirming now would double-book the court; this is a
    // refund conversation instead.
    expect(claimableStatesFor("booking")).toEqual(["pending"]);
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
    expect(result).toEqual({ settled: false, reason: "already-settled", status: "confirmed" });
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

  it("never calls topUpCustomerCreditTx for a booking payment, even after a successful claim", async () => {
    paymentDb.findUnique.mockResolvedValue(
      basePayment({ purpose: "booking", creditsGranted: null }),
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

    const result = await settlePayment("TP-1");

    expect(topUpMock).not.toHaveBeenCalled();
    expect(result).toEqual({ settled: true, reason: "settled", status: "confirmed" });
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
    expect(result).toEqual({ settled: false, reason: "not-approved", status: "declined" });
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
    expect(result).toEqual({ settled: false, reason: "amount-mismatch", status: "pending" });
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

    expect(result).toEqual({ settled: true, reason: "settled", status: "confirmed" });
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
      where: {
        customerId: BigInt(7),
        purpose: "topup",
        status: { in: ["pending", "expired"] },
      },
      orderBy: { createdAt: "desc" },
    });
  });
});
