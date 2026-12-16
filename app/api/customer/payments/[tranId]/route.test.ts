import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PaywayError } from "@/lib/payments/payway";

// R1 (final-fix-report, round 2): the poll route is the second settlement
// path, and it must never let an unauthored error escape as a bare
// framework 500 — customerFetcher's fallback message for a bodyless 500 is
// a raw developer string, and topup-sheet.tsx's poll used to key "stop
// polling" on `status === 500` alone, which a transport blip (PaywayError,
// not PaymentError) could trigger just as easily as a genuine verdict.
//
// requireCustomer, expireStalePayments, settlePayment and
// getPaymentForCustomer are the I/O boundaries; all are mocked, following
// the same importOriginal pattern as
// app/api/payments/aba/callback/route.test.ts so `e instanceof PaymentError`
// inside the route exercises the real class.
const {
  requireCustomerMock,
  expireStalePaymentsMock,
  settlePaymentMock,
  getPaymentForCustomerMock,
} = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  expireStalePaymentsMock: vi.fn(),
  settlePaymentMock: vi.fn(),
  getPaymentForCustomerMock: vi.fn(),
}));

vi.mock("@/lib/auth/customer-auth", () => ({
  requireCustomer: requireCustomerMock,
}));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

vi.mock("@/lib/core/payments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/payments")>();
  return {
    ...actual,
    expireStalePayments: expireStalePaymentsMock,
    settlePayment: settlePaymentMock,
    getPaymentForCustomer: getPaymentForCustomerMock,
  };
});

const { GET } = await import("./route");
const { PaymentError } = await import("@/lib/core/payments");

const SESSION = { customerId: "42", telegramId: "1", name: "Test", creditBalance: 0 };

function callGet(tranId: string) {
  return GET(
    new NextRequest(`http://localhost/api/customer/payments/${tranId}`),
    { params: Promise.resolve({ tranId }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  requireCustomerMock.mockResolvedValue({ session: SESSION });
  expireStalePaymentsMock.mockResolvedValue({ count: 0 });
});

describe("GET /api/customer/payments/[tranId]", () => {
  it("404s without calling settlePayment when the payment isn't the customer's own", async () => {
    getPaymentForCustomerMock.mockResolvedValue(null);

    const res = await callGet("TP-260915-NOTMINE");

    expect(res.status).toBe(404);
    expect(settlePaymentMock).not.toHaveBeenCalled();
  });

  it("maps a thrown PaymentError to its own status and message, unchanged", async () => {
    getPaymentForCustomerMock.mockResolvedValue({ tranId: "TP-1", status: "pending" });
    settlePaymentMock.mockRejectedValue(
      new PaymentError("We couldn't complete this top-up. Please contact support.", 500),
    );

    const res = await callGet("TP-1");
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toEqual({ error: "We couldn't complete this top-up. Please contact support." });
  });

  // The regression this closes: a PaywayError from checkTransaction's own
  // transport call is NOT a PaymentError, and used to rethrow into a bare,
  // bodyless framework 500 — indistinguishable, from the client's side, from
  // the genuine PaymentError 500 above. That collapsed "PayWay blipped, try
  // again" into "this payment is dead," which is exactly the harm class I1
  // was raised to eliminate. It must land somewhere the client recognises as
  // transient, not the same status as a real verdict.
  it("maps a non-PaymentError throw (e.g. a transport PaywayError) to a 503 transient response, not a bare 500", async () => {
    getPaymentForCustomerMock.mockResolvedValue({ tranId: "TP-1", status: "pending" });
    settlePaymentMock.mockRejectedValue(
      new PaywayError("PayWay check-transaction-2 was unreachable", "transport"),
    );

    const res = await callGet("TP-1");
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(res.status).not.toBe(500);
    // A fixed literal, not the PaywayError's own message — that message can
    // name internal endpoint paths and must never reach a customer.
    expect(body.error).not.toMatch(/PayWay|transport/i);
    expect(typeof body.error).toBe("string");
  });

  it("maps any other unexpected throw to the same 503 transient response", async () => {
    getPaymentForCustomerMock.mockResolvedValue({ tranId: "TP-1", status: "pending" });
    settlePaymentMock.mockRejectedValue(new TypeError("fetch failed"));

    const res = await callGet("TP-1");

    expect(res.status).toBe(503);
  });

  it("returns the settled status, credits and amount on success", async () => {
    // Two calls in the route: the ownership check, then the post-settlement
    // re-read — mockResolvedValueOnce queues them in that order.
    getPaymentForCustomerMock.mockResolvedValueOnce({ tranId: "TP-1", status: "pending" });
    getPaymentForCustomerMock.mockResolvedValueOnce({
      tranId: "TP-1",
      status: "confirmed",
      creditsGranted: { valueOf: () => 150 },
      amount: { valueOf: () => 25 },
    });
    settlePaymentMock.mockResolvedValue({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "topup",
      creditedReason: null,
    });

    const res = await callGet("TP-1");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      tranId: "TP-1",
      status: "confirmed",
      settledAs: "topup",
      creditedReason: null,
      bookingNo: null,
      credits: 150,
      amount: 25,
    });
  });

  // C2: this is the field book-client.tsx now branches its receipt on — a
  // booking-purpose payment can land on Payment.status "confirmed" whether
  // its nested booking claim won ("booking") or lost ("credit"), and the two
  // outcomes must never be indistinguishable to the client.
  it("forwards settledAs: 'credit' from settlePayment — the hold-lapsed-and-credited outcome", async () => {
    getPaymentForCustomerMock.mockResolvedValueOnce({ tranId: "GSC-1", status: "pending" });
    getPaymentForCustomerMock.mockResolvedValueOnce({
      tranId: "GSC-1",
      status: "confirmed",
      creditsGranted: null,
      amount: { valueOf: () => 20 },
    });
    settlePaymentMock.mockResolvedValue({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "credit",
      creditedReason: "hold-expired",
    });

    const res = await callGet("GSC-1");
    const body = await res.json();

    expect(body.settledAs).toBe("credit");
    expect(body.creditedReason).toBe("hold-expired");
  });

  // There are two ways to reach settledAs "credit" and they are NOT
  // interchangeable: the hold genuinely lapsing, and the balance being spent
  // by another split booking that settled first. In the second the hold had
  // not lapsed and the customer's credits were never taken, so the screen
  // must not tell them a hold expired. The client can only tell them apart if
  // this route carries the reason through.
  it("forwards creditedReason: 'balance-spent' distinctly from the hold-expired case", async () => {
    getPaymentForCustomerMock.mockResolvedValueOnce({ tranId: "GSC-1", status: "pending" });
    getPaymentForCustomerMock.mockResolvedValueOnce({
      tranId: "GSC-1",
      status: "confirmed",
      creditsGranted: null,
      amount: { valueOf: () => 9 },
    });
    settlePaymentMock.mockResolvedValue({
      settled: true,
      reason: "settled",
      status: "confirmed",
      settledAs: "credit",
      creditedReason: "balance-spent",
    });

    const res = await callGet("GSC-1");
    const body = await res.json();

    expect(body.settledAs).toBe("credit");
    expect(body.creditedReason).toBe("balance-spent");
  });

  it("reports settledAs: null when nothing was settled this call", async () => {
    getPaymentForCustomerMock.mockResolvedValueOnce({ tranId: "GSC-1", status: "pending" });
    getPaymentForCustomerMock.mockResolvedValueOnce({ tranId: "GSC-1", status: "pending", amount: 20 });
    settlePaymentMock.mockResolvedValue({
      settled: false,
      reason: "not-approved",
      status: "pending",
      settledAs: null,
      creditedReason: null,
    });

    const res = await callGet("GSC-1");
    const body = await res.json();

    expect(body.settledAs).toBeNull();
    expect(body.creditedReason).toBeNull();
  });
});
