import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    payment: { updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
    bookingModification: { findUnique: vi.fn(), updateMany: vi.fn() },
  };
  return {
    tx,
    paymentDb: { findUnique: vi.fn() },
    modificationDb: { findUnique: vi.fn() },
    transactionMock: vi.fn(),
    paywayMocks: {
      checkTransaction: vi.fn(),
      getTransactionDetail: vi.fn(),
      createTransaction: vi.fn(),
      generateTranId: vi.fn(() => "GSC-X"),
      mapStatusCode: vi.fn(),
    },
    topUpMock: vi.fn(),
    applyMock: vi.fn(),
    notifyModifiedMock: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    payment: mocks.paymentDb,
    bookingModification: mocks.modificationDb,
    $transaction: mocks.transactionMock,
  },
}));
vi.mock("@/lib/payments/payway", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/payments/payway")>();
  return { ...actual, ...mocks.paywayMocks };
});
vi.mock("@/lib/core/customers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/customers")>();
  return { ...actual, topUpCustomerCreditTx: mocks.topUpMock };
});
vi.mock("@/lib/core/booking-notice", () => ({
  notifyBookingConfirmed: vi.fn(),
  notifyBookingModified: mocks.notifyModifiedMock,
}));
vi.mock("@/lib/core/booking-modifications", () => ({ applyModificationTx: mocks.applyMock }));

const { claimableStatesFor, settlePayment, CREDITED_ACTION_MODIFICATION } = await import("./payments");
const { InsufficientCreditError } = await import("@/lib/core/customers");

const payment = {
  id: BigInt(55),
  tranId: "GSC-X",
  purpose: "modification",
  status: "pending",
  amount: 7,
  creditsGranted: null,
  customerId: BigInt(7),
  bookingId: BigInt(101),
};
const mod = { id: BigInt(900), bookingId: BigInt(101), paymentId: BigInt(55), status: "pending" };

/* Paying the extra for a booking change (2026-09-26): the winning settle
 * applies the change; if it can't be made any more, the ABA amount becomes
 * credit and the booking is left as it was. */
describe("settlePayment — booking modification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.transactionMock.mockImplementation((fn: (tx: unknown) => unknown) => fn(mocks.tx));
    mocks.paymentDb.findUnique.mockResolvedValue(payment);
    mocks.paywayMocks.checkTransaction.mockResolvedValue({ paymentStatusCode: 0, apv: "A", total: 7 });
    mocks.paywayMocks.mapStatusCode.mockReturnValue({ status: "approved", isApproved: true });
    mocks.paywayMocks.getTransactionDetail.mockResolvedValue(null);
    mocks.tx.payment.updateMany.mockResolvedValue({ count: 1 });
    mocks.tx.bookingModification.findUnique.mockResolvedValue(mod);
    mocks.tx.bookingModification.updateMany.mockResolvedValue({ count: 1 });
    mocks.applyMock.mockResolvedValue({ ok: true });
  });

  it("is claimable while pending or expired, like a booking payment", () => {
    expect(claimableStatesFor("modification")).toEqual(["pending", "expired"]);
  });

  it("applies the change, debiting the credit part", async () => {
    const r = await settlePayment("GSC-X");

    expect(r).toMatchObject({ settled: true, settledAs: "modification" });
    expect(mocks.tx.bookingModification.findUnique).toHaveBeenCalledWith({ where: { paymentId: BigInt(55) } });
    expect(mocks.applyMock).toHaveBeenCalledWith(mocks.tx, mod, { debitCredit: true, now: expect.any(Date) });
    expect(mocks.topUpMock).not.toHaveBeenCalled();
    expect(mocks.notifyModifiedMock).toHaveBeenCalledWith({ paymentId: BigInt(55) });
  });

  it("credits the ABA amount when the change can't be made any more", async () => {
    mocks.applyMock.mockResolvedValue({ ok: false, reason: "That time isn't available any more." });

    const r = await settlePayment("GSC-X");

    expect(r).toMatchObject({ settled: true, settledAs: "credit", creditedReason: "change-unavailable" });
    expect(mocks.notifyModifiedMock).not.toHaveBeenCalled();
    expect(mocks.topUpMock).toHaveBeenCalledWith(mocks.tx, BigInt(7), 7, {
      action: CREDITED_ACTION_MODIFICATION,
      paymentId: BigInt(55),
    });
    expect(mocks.tx.bookingModification.updateMany).toHaveBeenCalledWith({
      where: { paymentId: BigInt(55), status: "pending" },
      data: { status: "credited", reason: "That time isn't available any more." },
    });
  });

  it("credits in a fresh transaction when the slot is taken at the write", async () => {
    mocks.applyMock.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));

    const r = await settlePayment("GSC-X");

    expect(mocks.transactionMock).toHaveBeenCalledTimes(2);
    expect(mocks.tx.payment.updateMany).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ settled: true, settledAs: "credit", creditedReason: "change-unavailable" });
    expect(mocks.topUpMock).toHaveBeenCalledTimes(1);
  });

  it("credits in a fresh transaction when the credit part was spent elsewhere", async () => {
    mocks.applyMock.mockRejectedValueOnce(new InsufficientCreditError());

    const r = await settlePayment("GSC-X");

    expect(r).toMatchObject({ settledAs: "credit" });
    expect(mocks.topUpMock).toHaveBeenCalledTimes(1);
  });

  it("credits a payment whose modification is missing or no longer pending", async () => {
    mocks.tx.bookingModification.findUnique.mockResolvedValue({ ...mod, status: "applied" });

    const r = await settlePayment("GSC-X");

    expect(r).toMatchObject({ settledAs: "credit" });
    expect(mocks.applyMock).not.toHaveBeenCalled();
  });

  it("the claim loser applies nothing and reports what the winner did", async () => {
    mocks.tx.payment.updateMany.mockResolvedValue({ count: 0 });
    mocks.tx.payment.findUniqueOrThrow.mockResolvedValue({ ...payment, status: "confirmed" });
    mocks.tx.bookingModification.findUnique.mockResolvedValue({ ...mod, status: "applied" });

    const r = await settlePayment("GSC-X");

    expect(r).toMatchObject({ settled: false, settledAs: "modification" });
    expect(mocks.applyMock).not.toHaveBeenCalled();
    expect(mocks.notifyModifiedMock).not.toHaveBeenCalled();
    expect(mocks.topUpMock).not.toHaveBeenCalled();
  });

  it("an already-settled credited change reports credit", async () => {
    mocks.paymentDb.findUnique.mockResolvedValue({ ...payment, status: "confirmed" });
    mocks.modificationDb.findUnique.mockResolvedValue({ ...mod, status: "credited" });

    const r = await settlePayment("GSC-X");

    expect(r).toMatchObject({ settled: false, settledAs: "credit", creditedReason: "change-unavailable" });
  });
});
