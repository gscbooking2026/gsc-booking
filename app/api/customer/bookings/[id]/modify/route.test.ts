import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { requireCustomerMock, modifyMock, quoteMock, expireMock, notifyMock } = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  modifyMock: vi.fn(),
  quoteMock: vi.fn(),
  expireMock: vi.fn(),
  notifyMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/customer-auth", () => ({ requireCustomer: requireCustomerMock }));
vi.mock("@/lib/core/booking-modify", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/booking-modify")>();
  return { ...actual, modifyCustomerBooking: modifyMock, quoteBookingModification: quoteMock };
});
vi.mock("@/lib/core/payments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/payments")>();
  return { ...actual, expireStaleBookingHolds: expireMock };
});
vi.mock("@/lib/core/booking-notice", () => ({ notifyBookingModified: notifyMock }));

const { POST: modify } = await import("./route");
const { POST: quote } = await import("./quote/route");
const { BookingError } = await import("@/lib/core/bookings");

const SESSION = { customerId: "42", telegramId: "1", name: "T", creditBalance: 0 };
const BODY = { courtId: "1", date: "2026-12-20", hours: ["18:00"], pricingMode: "full_court", peopleCount: 1 };
const ctx = (id = "7") => ({ params: Promise.resolve({ id }) }) as never;

function req(body: unknown) {
  return new NextRequest("http://localhost/api/customer/bookings/7/modify", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  requireCustomerMock.mockResolvedValue({ session: SESSION });
  expireMock.mockResolvedValue({ count: 0 });
});

describe.each([
  ["modify", modify, modifyMock],
  ["quote", quote, quoteMock],
] as const)("POST …/%s", (_name, handler, core) => {
  it("401s without a session", async () => {
    const unauth = new Response(null, { status: 401 });
    requireCustomerMock.mockResolvedValue({ error: unauth });
    const res = await handler(req(BODY), ctx());
    expect(res.status).toBe(401);
    expect(core).not.toHaveBeenCalled();
  });

  it("400s on a bad body and a bad id", async () => {
    expect((await handler(req({ courtId: "1" }), ctx())).status).toBe(400);
    expect((await handler(req(BODY), ctx("abc"))).status).toBe(400);
    expect(core).not.toHaveBeenCalled();
  });

  it("maps a BookingError to its status and message", async () => {
    core.mockRejectedValue(new BookingError("Changes close 2 hours before the session. Call the front desk.", 409));
    const res = await handler(req(BODY), ctx());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Changes close 2 hours before the session. Call the front desk." });
  });

  it("runs the hold sweep before the core call, and survives its failure", async () => {
    expireMock.mockRejectedValue(new Error("boom"));
    core.mockResolvedValue({ status: "applied", bookingId: 9, due: 0, refunded: 0, debited: 0 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await handler(req(BODY), ctx());
    expect(expireMock.mock.invocationCallOrder[0]).toBeLessThan(core.mock.invocationCallOrder[0]);
    expect(core).toHaveBeenCalledWith(BigInt(7), BigInt(42), expect.objectContaining({ courtId: "1" }));
  });
});

describe("POST …/modify results", () => {
  it("applied: returns the result and notifies", async () => {
    modifyMock.mockResolvedValue({ status: "applied", bookingId: BigInt(9), due: -5, refunded: 5, debited: 0 });
    const res = await modify(req(BODY), ctx());
    expect(await res.json()).toEqual({ status: "applied", bookingId: "9", due: -5, refunded: 5 });
    expect(notifyMock).toHaveBeenCalledWith(BigInt(9));
  });

  it("pending: returns the payment with the deeplink and does not notify", async () => {
    modifyMock.mockResolvedValue({
      status: "pending",
      bookingId: BigInt(9),
      due: 10,
      payment: { tranId: "T1", expiresAt: new Date("2026-11-12T10:00:00.000Z"), deeplink: "abamobilebank://x" },
    });
    const res = await modify(req({ ...BODY, payWith: "khqr" }), ctx());
    expect(await res.json()).toEqual({
      status: "pending",
      bookingId: "9",
      due: 10,
      payment: { tranId: "T1", expiresAt: "2026-11-12T10:00:00.000Z", deeplink: "abamobilebank://x" },
    });
    expect(notifyMock).not.toHaveBeenCalled();
  });
});

describe("POST …/modify/quote result", () => {
  it("returns the quote", async () => {
    quoteMock.mockResolvedValue({ due: 3, changesLeft: 2 });
    const res = await quote(req(BODY), ctx());
    expect(await res.json()).toEqual({ due: 3, changesLeft: 2 });
  });
});
