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

vi.mock("@/lib/core/payments", () => ({
  settlePayment: settlePaymentMock,
}));

vi.mock("@/lib/payments/payway", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/payments/payway")>();
  return { ...actual, paywayConfig: paywayConfigMock };
});

const { POST, PUSH_BACK_HASH_ORDER } = await import("./route");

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
});
