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

const { POST, PUSH_BACK_HASH_ORDER } = await import("./route");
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
});
