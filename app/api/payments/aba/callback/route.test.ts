import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashFields } from "@/lib/payments/payway";

// Only the two I/O-shaped calls this route makes are mocked: settlePayment
// (so no DB or network is touched) and paywayConfig (so a fixed test API key
// is used instead of reading the real, empty .env). hashFields itself stays
// real — importOriginal, following the same pattern lib/core/payments.test.ts
// uses for @/lib/payments/payway — so the route's actual signature check is
// what's under test, not a stand-in for it.
const { settlePaymentMock, paywayConfigMock } = vi.hoisted(() => ({
  settlePaymentMock: vi.fn(),
  paywayConfigMock: vi.fn(),
}));

// lib/core/payments.ts imports the real Prisma client at module scope
// (transitively, via lib/core/customers.ts too) purely as an unused-at-import
// side effect of `importOriginal` below — stub it out so pulling in the real
// module for PaymentError doesn't try to construct a real PrismaClient.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

// PaymentError stays the real class (importOriginal) so `e instanceof
// PaymentError` in the route works exactly as it does in production — only
// settlePayment itself, the I/O boundary, is replaced.
vi.mock("@/lib/core/payments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/payments")>();
  return { ...actual, settlePayment: settlePaymentMock };
});

vi.mock("@/lib/payments/payway", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/payments/payway")>();
  return { ...actual, paywayConfig: paywayConfigMock };
});

const { POST, PUSH_BACK_HASH_ORDER, parsePushBack } = await import("./route");
const { PaymentError } = await import("@/lib/core/payments");

const API_KEY = "test-api-key";

function signedFields(overrides: Record<string, string> = {}) {
  const fields: Record<string, string> = {
    tran_id: "TP-260915-TESTMOCK",
    apv: "123456",
    status: "0",
    ...overrides,
  };
  fields.hash = hashFields(fields, PUSH_BACK_HASH_ORDER, API_KEY);
  return fields;
}

function postCallback(fields: Record<string, string>) {
  return POST(
    new Request("http://localhost/api/payments/aba/callback", {
      method: "POST",
      body: new URLSearchParams(fields).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  paywayConfigMock.mockReturnValue({
    baseUrl: "https://sandbox.example",
    merchantId: "merchant",
    apiKey: API_KEY,
    returnUrl: "https://app.example/callback",
    continueSuccessUrl: "https://app.example/success",
  });
});

describe("POST /api/payments/aba/callback", () => {
  it("rejects a request with a wrong hash, and never reaches settlement", async () => {
    const fields = signedFields();
    fields.hash = "obviously-wrong-hash";

    const res = await postCallback(fields);

    expect(res.status).toBe(400);
    expect(settlePaymentMock).not.toHaveBeenCalled();
  });

  it("rejects a request with no hash at all, and never reaches settlement", async () => {
    const fields = signedFields();
    delete fields.hash;

    const res = await postCallback(fields);

    expect(res.status).toBe(400);
    expect(settlePaymentMock).not.toHaveBeenCalled();
  });

  it("rejects a request with no tran_id, and never reaches settlement", async () => {
    // Signed correctly over an empty tran_id — a missing field hashes as ""
    // per hashFields — so this exercises the tran_id check specifically,
    // not signature failure.
    const fields = signedFields({ tran_id: "" });

    const res = await postCallback(fields);

    expect(res.status).toBe(400);
    expect(settlePaymentMock).not.toHaveBeenCalled();
  });

  it("returns 503 and never reaches settlement when PayWay is not configured", async () => {
    paywayConfigMock.mockImplementation(() => {
      throw new Error("ABA PayWay is not configured: missing ABA_PAYWAY_API_KEY");
    });

    const res = await postCallback(signedFields());

    expect(res.status).toBe(503);
    expect(settlePaymentMock).not.toHaveBeenCalled();
  });

  it("accepts a correctly-signed request and calls settlePayment with its tran_id", async () => {
    settlePaymentMock.mockResolvedValue({ settled: true, reason: "settled", status: "confirmed" });

    const res = await postCallback(signedFields());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(settlePaymentMock).toHaveBeenCalledTimes(1);
    expect(settlePaymentMock).toHaveBeenCalledWith("TP-260915-TESTMOCK");
    expect(body).toEqual({ ok: true, reason: "settled" });
  });

  it("returns 200 for a duplicate delivery settlePayment reports as already-settled", async () => {
    settlePaymentMock.mockResolvedValue({
      settled: false,
      reason: "already-settled",
      status: "confirmed",
    });

    const res = await postCallback(signedFields());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, reason: "already-settled" });
  });

  it("returns 500 with a fixed body, not a thrown error, when settlePayment rejects with a PaymentError", async () => {
    settlePaymentMock.mockRejectedValue(
      new PaymentError("We couldn't complete this top-up. Please contact support.", 500),
    );

    const res = await postCallback(signedFields());
    const body = await res.json();

    expect(res.status).toBe(500);
    // Fixed literal, not PaymentError.message forwarded — ABA is the
    // audience here, not the customer the message was written for.
    expect(body).toEqual({ error: "Settlement failed" });
  });

  it("returns 500 with a fixed body, not a thrown error, when settlePayment rejects with a generic/transient error", async () => {
    settlePaymentMock.mockRejectedValue(new Error("PayWay check-transaction-2 was unreachable"));

    const res = await postCallback(signedFields());
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toEqual({ error: "Settlement failed" });
  });

  // I2: settlePayment can also return (not throw) a "not-approved" outcome.
  // Whether that gets a 200 or a 500 depends on whether ABA's answer is
  // final — a retry cannot change a decline, but it might well resolve a
  // pending/created/unparseable status. The route must not treat every
  // returned result as "processed, stop retrying".
  describe("not-approved outcomes — final vs retryable", () => {
    it.each(["declined", "cancelled", "refunded"] as const)(
      "returns 200 for a final not-approved status (%s) — no retry could change it",
      async (status) => {
        settlePaymentMock.mockResolvedValue({ settled: false, reason: "not-approved", status });

        const res = await postCallback(signedFields());
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body).toEqual({ ok: true, reason: "not-approved" });
      },
    );

    it.each(["pending", "created", "error"] as const)(
      "returns 500 for a non-final not-approved status (%s) — a retry may still succeed",
      async (status) => {
        settlePaymentMock.mockResolvedValue({ settled: false, reason: "not-approved", status });

        const res = await postCallback(signedFields());
        const body = await res.json();

        // Non-2xx and distinct from the thrown-PaymentError 500 above: ABA
        // must keep retrying, exactly like the docblock's "a later ABA retry
        // may simply succeed" promise for a thrown transient error.
        expect(res.status).toBe(500);
        expect(body).toEqual({ error: "Not yet final" });
      },
    );

    it("still returns 200 for settled and already-settled regardless of status field", async () => {
      settlePaymentMock.mockResolvedValue({ settled: true, reason: "settled", status: "confirmed" });
      const settledRes = await postCallback(signedFields());
      expect(settledRes.status).toBe(200);

      settlePaymentMock.mockResolvedValue({
        settled: false,
        reason: "already-settled",
        status: "confirmed",
      });
      const dupRes = await postCallback(signedFields());
      expect(dupRes.status).toBe(200);
    });

    it("returns 200 for not-found and amount-mismatch — no retry changes either", async () => {
      settlePaymentMock.mockResolvedValue({ settled: false, reason: "not-found", status: "unknown" });
      const notFoundRes = await postCallback(signedFields());
      expect(notFoundRes.status).toBe(200);

      settlePaymentMock.mockResolvedValue({
        settled: false,
        reason: "amount-mismatch",
        status: "pending",
      });
      const mismatchRes = await postCallback(signedFields());
      expect(mismatchRes.status).toBe(200);
    });
  });
});

// A real push-back (2026-10-02) logged `tranId: undefined` under the
// urlencoded-only parse — ABA's body is read as JSON too.
describe("parsePushBack", () => {
  it("reads a urlencoded body", () => {
    expect(
      parsePushBack("tran_id=T1&status=0", "application/x-www-form-urlencoded"),
    ).toEqual({ tran_id: "T1", status: "0" });
  });

  it("reads a JSON body, turning numbers and objects into strings", () => {
    expect(
      parsePushBack(
        JSON.stringify({ tran_id: "T1", apv: "123", status: 0, return_params: { a: 1 } }),
        "application/json",
      ),
    ).toEqual({ tran_id: "T1", apv: "123", status: "0", return_params: '{"a":1}' });
  });

  it("reads a JSON body even without a JSON content type", () => {
    expect(parsePushBack('{"tran_id":"T1"}', null)).toEqual({ tran_id: "T1" });
  });
});

describe("POST /api/payments/aba/callback — JSON body", () => {
  it("settles a correctly signed JSON push-back", async () => {
    settlePaymentMock.mockResolvedValue({ settled: true, reason: "settled", status: "confirmed" });
    const fields = signedFields();

    const res = await POST(
      new Request("http://localhost/api/payments/aba/callback", {
        method: "POST",
        body: JSON.stringify({ ...fields, status: 0 }),
        headers: { "content-type": "application/json" },
      }),
    );

    expect(res.status).toBe(200);
    expect(settlePaymentMock).toHaveBeenCalledWith("TP-260915-TESTMOCK");
  });
});
