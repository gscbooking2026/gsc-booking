import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  snapshotMock: vi.fn(),
}));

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

/* A taken hour is never offered, whoever holds it. */
describe("GET /api/customer/availability", () => {
  it("marks booked hours unavailable and open ones available", async () => {
    const body = await (await get("date=2026-09-28")).json();

    expect(body.courts[0].hours.map((h: { available: boolean }) => h.available)).toEqual([false, false, true]);
  });

  it("ignores a left-over ownBookingId — the customer's own booking still blocks", async () => {
    const body = await (await get("date=2026-09-28&ownBookingId=101")).json();

    expect(body.courts[0].hours.map((h: { available: boolean }) => h.available)).toEqual([false, false, true]);
  });

  it("lists only the court types of the courts returned, not every branch's", async () => {
    mocks.snapshotMock.mockResolvedValueOnce({
      courts: [
        { id: "5", code: "C1", status: "active", branch: { id: "1", name: "Main" }, courtType: { id: "8", name: "Pickleball" }, sport: null, hours: [] },
        { id: "6", code: "C2", status: "active", branch: { id: "1", name: "Main" }, courtType: { id: "8", name: "Pickleball" }, sport: null, hours: [] },
        { id: "7", code: "B1", status: "active", branch: { id: "1", name: "Main" }, courtType: { id: "2", name: "Badminton" }, sport: null, hours: [] },
      ],
      filterOptions: { courtTypes: [{ id: "4", name: "Pickleball - Standard - 88" }] },
    });

    const body = await (await get("date=2026-09-28&branchId=1")).json();

    expect(body.courtTypes).toEqual([
      { id: "2", name: "Badminton" },
      { id: "8", name: "Pickleball" },
    ]);
  });
});
