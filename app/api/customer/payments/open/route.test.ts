import { beforeEach, describe, expect, it, vi } from "vitest";

// C1: this route is the Mini App's resume hook — "do I have a top-up still
// waiting to settle?" — called on mount because the mobile checkout path
// hands off to the ABA app via `window.location.assign`, which can lose the
// only place a tranId was ever held (topup-sheet.tsx's component state).
// requireCustomer and the Prisma-backed helper are the two I/O boundaries;
// both are mocked so this exercises only the route's own logic — auth
// gating and the shape of what it hands back — same pattern as
// app/api/payments/aba/callback/route.test.ts.
const { requireCustomerMock, listOpenTopupMock, listOpenBookingMock } = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  listOpenTopupMock: vi.fn(),
  listOpenBookingMock: vi.fn(),
}));

vi.mock("@/lib/auth/customer-auth", () => ({
  requireCustomer: requireCustomerMock,
}));

vi.mock("@/lib/core/payments", () => ({
  listOpenTopupForCustomer: listOpenTopupMock,
  listOpenBookingPaymentForCustomer: listOpenBookingMock,
}));

const { GET } = await import("./route");

const UNAUTHORIZED = new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });

const SESSION = { customerId: "42", telegramId: "1", name: "Test", creditBalance: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  // Default: nothing open on either side, so a test exercising one doesn't
  // have to know about the other.
  listOpenTopupMock.mockResolvedValue(null);
  listOpenBookingMock.mockResolvedValue(null);
});

describe("GET /api/customer/payments/open", () => {
  it("never calls the database and returns the auth error when unauthenticated", async () => {
    requireCustomerMock.mockResolvedValue({ error: UNAUTHORIZED });

    const res = await GET();

    expect(res.status).toBe(401);
    expect(listOpenTopupMock).not.toHaveBeenCalled();
    expect(listOpenBookingMock).not.toHaveBeenCalled();
  });

  it("scopes the top-up lookup to the authenticated customer's id", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });

    await GET();

    expect(listOpenTopupMock).toHaveBeenCalledTimes(1);
    expect(listOpenTopupMock).toHaveBeenCalledWith(BigInt(42));
  });

  it("scopes the booking-payment lookup to the authenticated customer's id", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });

    await GET();

    expect(listOpenBookingMock).toHaveBeenCalledTimes(1);
    expect(listOpenBookingMock).toHaveBeenCalledWith(BigInt(42));
  });

  it("returns payment: null and bookingPayment: null when there is nothing open to resume", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ payment: null, bookingPayment: null });
  });

  it("returns tranId, amount and credits for an open top-up, coerced to number", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });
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
      bookingPayment: null,
    });
  });

  it("reports credits: null rather than 0 when creditsGranted is absent", async () => {
    // Number(null) is 0, not an absence — collapsing that here would be the
    // same silent-zero-credit trap settlePayment's own creditsGranted guard
    // exists to prevent (lib/core/payments.ts). The route must preserve
    // `null` through to the client rather than defaulting it.
    requireCustomerMock.mockResolvedValue({ session: SESSION });
    listOpenTopupMock.mockResolvedValue({
      tranId: "TP-260915-ABCDEFGH",
      amount: 25,
      creditsGranted: null,
    });

    const res = await GET();
    const body = await res.json();

    expect(body.payment.credits).toBeNull();
  });

  it("returns tranId, amount and the booking's id/no for an open booking payment, coerced to number", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });
    listOpenBookingMock.mockResolvedValue({
      tranId: "GSC-260915-ABCDEFGH",
      amount: { valueOf: () => 35 },
      bookingId: BigInt(101),
      booking: { id: BigInt(101), no: "GSC-0001" },
    });

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.bookingPayment).toEqual({
      tranId: "GSC-260915-ABCDEFGH",
      amount: 35,
      bookingId: "101",
      bookingNo: "GSC-0001",
    });
  });
});
