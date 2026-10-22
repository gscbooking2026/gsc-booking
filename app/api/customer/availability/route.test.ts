import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  snapshotMock: vi.fn(),
  bookingDb: { findFirst: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: { booking: mocks.bookingDb } }));
vi.mock("@/lib/auth/customer-auth", () => ({ requireCustomer: mocks.requireCustomerMock }));
vi.mock("@/lib/core/live-courts", () => ({ getLiveCourtsSnapshot: mocks.snapshotMock }));

const { GET } = await import("./route");

function hour(h: string, bookingId: string | null) {
  return {
    hour: h,
    durationMinutes: 30,
    fullCourtRate: 6,
    perPersonRate: 2,
    booking: bookingId ? { id: bookingId, no: "GSC-1", customerName: "Someone", status: "confirmed" } : null,
    block: null,
  };
}

function get(query: string) {
  return GET(new NextRequest(`http://localhost/api/customer/availability?${query}`));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireCustomerMock.mockResolvedValue({ session: { customerId: "42" } });
  mocks.snapshotMock.mockResolvedValue({
    courts: [
      {
        id: "5",
        code: "C1",
        status: "active",
        branch: { id: "2", name: "Main" },
        courtType: { id: "8", name: "Pickleball" },
        sport: null,
        hours: [hour("18:00", "101"), hour("18:30", "202"), hour("19:00", null)],
      },
    ],
    filterOptions: { courtTypes: [] },
  });
});

/* Modify screen (2026-09-26): the customer's own booking's hours show as free
 * so they can shift within them — only when that booking is theirs. */
describe("GET /api/customer/availability — ownBookingId", () => {
  it("shows the customer's own booking's hours as available", async () => {
    mocks.bookingDb.findFirst.mockResolvedValue({ id: BigInt(101) });

    const body = await (await get("date=2026-09-28&ownBookingId=101")).json();

    expect(body.courts[0].hours.map((h: { available: boolean }) => h.available)).toEqual([true, false, true]);
    expect(mocks.bookingDb.findFirst).toHaveBeenCalledWith({
      where: { id: BigInt(101), customerId: BigInt(42) },
      select: { id: true },
    });
  });

  it("404s another customer's booking", async () => {
    mocks.bookingDb.findFirst.mockResolvedValue(null);

    const res = await get("date=2026-09-28&ownBookingId=202");

    expect(res.status).toBe(404);
  });

  it("is unchanged without it", async () => {
    const body = await (await get("date=2026-09-28")).json();

    expect(body.courts[0].hours.map((h: { available: boolean }) => h.available)).toEqual([false, false, true]);
    expect(mocks.bookingDb.findFirst).not.toHaveBeenCalled();
  });
});
