import { beforeEach, describe, expect, it, vi } from "vitest";

// C1: this route is the Mini App's resume hook — "do I have a top-up still
// waiting to settle?" — called on mount because the mobile checkout path
// hands off to the ABA app via `window.location.assign`, which can lose the
// only place a tranId was ever held (topup-sheet.tsx's component state).
// requireCustomer and the Prisma-backed helper are the two I/O boundaries;
// both are mocked so this exercises only the route's own logic — auth
// gating and the shape of what it hands back — same pattern as
// app/api/payments/aba/callback/route.test.ts.
const { requireCustomerMock, listOpenTopupMock } = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  listOpenTopupMock: vi.fn(),
}));

vi.mock("@/lib/auth/customer-auth", () => ({
  requireCustomer: requireCustomerMock,
}));

vi.mock("@/lib/core/payments", () => ({
  listOpenTopupForCustomer: listOpenTopupMock,
}));

const { GET } = await import("./route");

const UNAUTHORIZED = new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/customer/payments/open", () => {
  it("never calls the database and returns the auth error when unauthenticated", async () => {
    requireCustomerMock.mockResolvedValue({ error: UNAUTHORIZED });

    const res = await GET();

    expect(res.status).toBe(401);
    expect(listOpenTopupMock).not.toHaveBeenCalled();
  });

  it("scopes the lookup to the authenticated customer's id", async () => {
    requireCustomerMock.mockResolvedValue({
      session: { customerId: "42", telegramId: "1", name: "Test", creditBalance: 0 },
    });
    listOpenTopupMock.mockResolvedValue(null);

    await GET();

    expect(listOpenTopupMock).toHaveBeenCalledTimes(1);
    expect(listOpenTopupMock).toHaveBeenCalledWith(BigInt(42));
  });

  it("returns payment: null when there is nothing open to resume", async () => {
    requireCustomerMock.mockResolvedValue({
      session: { customerId: "42", telegramId: "1", name: "Test", creditBalance: 0 },
    });
    listOpenTopupMock.mockResolvedValue(null);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ payment: null });
  });

  it("returns tranId, amount and credits for an open top-up, coerced to number", async () => {
    requireCustomerMock.mockResolvedValue({
      session: { customerId: "42", telegramId: "1", name: "Test", creditBalance: 0 },
    });
    listOpenTopupMock.mockResolvedValue({
      tranId: "TP-260915-ABCDEFGH",
      // Prisma Decimal fields come back as objects with their own toString/
      // valueOf, not plain numbers — Number(...) is what the route relies on
      // to normalise them for JSON, so the mock intentionally isn't a bare
      // number for `amount`.
      amount: { valueOf: () => 25 },
      creditsGranted: { valueOf: () => 150 },
    });

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      payment: { tranId: "TP-260915-ABCDEFGH", amount: 25, credits: 150 },
    });
  });

  it("reports credits: null rather than 0 when creditsGranted is absent", async () => {
    // Number(null) is 0, not an absence — collapsing that here would be the
    // same silent-zero-credit trap settlePayment's own creditsGranted guard
    // exists to prevent (lib/core/payments.ts). The route must preserve
    // `null` through to the client rather than defaulting it.
    requireCustomerMock.mockResolvedValue({
      session: { customerId: "42", telegramId: "1", name: "Test", creditBalance: 0 },
    });
    listOpenTopupMock.mockResolvedValue({
      tranId: "TP-260915-ABCDEFGH",
      amount: 25,
      creditsGranted: null,
    });

    const res = await GET();
    const body = await res.json();

    expect(body.payment.credits).toBeNull();
  });
});
