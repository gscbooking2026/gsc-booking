import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  requestMock: vi.fn(),
  quoteMock: vi.fn(),
  notifyMock: vi.fn(),
  refundNotifyMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/customer-auth", () => ({ requireCustomer: mocks.requireCustomerMock }));
vi.mock("@/lib/core/booking-modifications", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/booking-modifications")>();
  return { ...actual, requestModification: mocks.requestMock, quoteModification: mocks.quoteMock };
});
vi.mock("@/lib/core/booking-notice", () => ({ notifyBookingModified: mocks.notifyMock }));
vi.mock("@/lib/core/refund-notice", () => ({ notifyModificationRefund: mocks.refundNotifyMock }));

const { POST: modify } = await import("./route");
const { POST: quote } = await import("./quote/route");
const { BookingError } = await import("@/lib/core/bookings");
const { PaymentError } = await import("@/lib/core/payments");

const SESSION = { customerId: "42", telegramId: "1", name: "Test", creditBalance: 0 };
const BODY = { courtId: "5", date: "2026-09-28", hours: ["18:00", "18:30"] };

function call(handler: (req: NextRequest, ctx: never) => Promise<Response>, body: unknown, id = "101") {
  return handler(
    new NextRequest(`http://localhost/api/customer/bookings/${id}/modify`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id }) } as never,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireCustomerMock.mockResolvedValue({ session: SESSION });
});

/* Customer booking modification routes (2026-09-26). */
describe("POST /api/customer/bookings/[id]/modify/quote", () => {
  it("quotes for the signed-in customer's booking", async () => {
    mocks.quoteMock.mockResolvedValue({ newTotal: 16, difference: -8 });

    const res = await call(quote, BODY);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ quote: { newTotal: 16, difference: -8 } });
    expect(mocks.quoteMock).toHaveBeenCalledWith(BigInt(101), BigInt(42), expect.objectContaining(BODY));
  });

  it("400s a bad body", async () => {
    const res = await call(quote, { courtId: "5", date: "tomorrow", hours: [] });

    expect(res.status).toBe(400);
    expect(mocks.quoteMock).not.toHaveBeenCalled();
  });

  it("maps a BookingError to its status", async () => {
    mocks.quoteMock.mockRejectedValue(new BookingError("That time isn't available any more.", 409));

    const res = await call(quote, BODY);

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "That time isn't available any more." });
  });

  it("401s without a customer session", async () => {
    mocks.requireCustomerMock.mockResolvedValue({
      error: new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    });

    expect((await call(quote, BODY)).status).toBe(401);
    expect(mocks.quoteMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/customer/bookings/[id]/modify", () => {
  it("applies at once and sends BOOKING UPDATED", async () => {
    mocks.requestMock.mockResolvedValue({
      status: "applied",
      modificationId: BigInt(900),
      difference: -8,
      creditApplied: 0,
      refunded: 8,
    });

    const res = await call(modify, BODY);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "applied", difference: -8, creditApplied: 0, refunded: 8 });
    expect(mocks.notifyMock).toHaveBeenCalledWith({ id: BigInt(900) });
    expect(mocks.refundNotifyMock).toHaveBeenCalledWith(BigInt(900));
  });

  it("sends no refund message when nothing was refunded", async () => {
    mocks.requestMock.mockResolvedValue({
      status: "applied",
      modificationId: BigInt(901),
      difference: 5,
      creditApplied: 5,
      refunded: 0,
    });

    await call(modify, BODY);

    expect(mocks.notifyMock).toHaveBeenCalledWith({ id: BigInt(901) });
    expect(mocks.refundNotifyMock).not.toHaveBeenCalled();
  });

  it("returns only the payment reference and expiry when ABA is due", async () => {
    const expiresAt = new Date("2026-09-26T02:10:00.000Z");
    mocks.requestMock.mockResolvedValue({
      status: "pending",
      difference: 12,
      creditApplied: 5,
      bankDue: 7,
      payment: { tranId: "GSC-X", amount: 7, expiresAt, qrString: "secret", abapayDeeplink: "abamobilebank://x" },
    });

    const res = await call(modify, { ...BODY, paymentOption: "abapay_khqr" });

    expect(await res.json()).toEqual({
      status: "pending",
      difference: 12,
      creditApplied: 5,
      bankDue: 7,
      payment: { tranId: "GSC-X", expiresAt: expiresAt.toISOString() },
    });
    expect(mocks.notifyMock).not.toHaveBeenCalled();
    expect(mocks.requestMock).toHaveBeenCalledWith(
      BigInt(101),
      BigInt(42),
      expect.objectContaining({ paymentOption: "abapay_khqr" }),
    );
  });

  it("passes the customer's payWith pick through", async () => {
    mocks.requestMock.mockResolvedValue({ status: "applied", modificationId: BigInt(902), difference: 5, creditApplied: 5, refunded: 0 });

    await call(modify, { ...BODY, payWith: "khqr" });

    expect(mocks.requestMock).toHaveBeenCalledWith(
      BigInt(101),
      BigInt(42),
      expect.objectContaining({ payWith: "khqr" }),
    );
  });

  it("maps a PaymentError to its status", async () => {
    mocks.requestMock.mockRejectedValue(new PaymentError("Could not reach the payment gateway.", 502));

    expect((await call(modify, BODY)).status).toBe(502);
  });

  it("400s a non-numeric id", async () => {
    expect((await call(modify, BODY, "abc")).status).toBe(400);
    expect(mocks.requestMock).not.toHaveBeenCalled();
  });
});
