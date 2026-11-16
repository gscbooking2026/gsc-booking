import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { requireCustomerMock, resolveMock } = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  resolveMock: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/customer-auth", () => ({ requireCustomer: requireCustomerMock }));
vi.mock("@/lib/core/booking-versions", () => ({ resolveActiveBookingId: resolveMock }));

const { GET } = await import("./route");
const call = (id = "7") =>
  GET(new NextRequest("http://localhost/x"), { params: Promise.resolve({ id }) } as never);

beforeEach(() => {
  vi.clearAllMocks();
  requireCustomerMock.mockResolvedValue({ session: { customerId: "42" } });
});

describe("GET /api/customer/bookings/[id]/active", () => {
  it("401s without a session", async () => {
    requireCustomerMock.mockResolvedValue({ error: new Response(null, { status: 401 }) });
    expect((await call()).status).toBe(401);
  });
  it("400s on a bad id", async () => {
    expect((await call("x")).status).toBe(400);
  });
  it("returns the active id for an old id", async () => {
    resolveMock.mockResolvedValue(BigInt(12));
    const res = await call();
    expect(resolveMock).toHaveBeenCalledWith(BigInt(7), BigInt(42));
    expect(await res.json()).toEqual({ id: "12" });
  });
  it("404s when it isn't the customer's", async () => {
    resolveMock.mockResolvedValue(null);
    const res = await call();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Booking not found." });
  });
});
