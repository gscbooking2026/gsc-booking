import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { requireApiPermissionMock, quoteWalkInBookingMock } = vi.hoisted(() => ({
  requireApiPermissionMock: vi.fn(),
  quoteWalkInBookingMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

vi.mock("@/lib/auth/admin-auth", () => ({
  requireApiPermission: requireApiPermissionMock,
}));

// BookingError and the real walkInBookingInputSchema come through unmocked, so
// the route's own validation and error mapping are what these tests exercise.
vi.mock("@/lib/core/bookings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/bookings")>();
  return { ...actual, quoteWalkInBooking: quoteWalkInBookingMock };
});

const { POST } = await import("./route");
const { BookingError } = await import("@/lib/core/bookings");

function post(payload: unknown) {
  return POST(
    new NextRequest("http://localhost/api/admin/bookings/quote", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  );
}

const SELECTION = {
  courtId: "1",
  date: "2026-09-20",
  hours: ["18:00"],
  pricingMode: "full_court",
  peopleCount: 1,
  customerId: "7",
};

describe("POST /api/admin/bookings/quote", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireApiPermissionMock.mockResolvedValue({ session: { userId: "3" } });
    quoteWalkInBookingMock.mockResolvedValue({
      subTotal: 24,
      discount: 4,
      total: 20,
      coupon: { redeemCode: "WEEKEND20" },
      creditApplied: 0,
      bankDue: 20,
    });
  });

  it("requires permission to manage bookings", async () => {
    requireApiPermissionMock.mockResolvedValue({
      error: Response.json({ error: "Forbidden" }, { status: 403 }),
    });

    const res = await post({ ...SELECTION, redeemCode: "WEEKEND20" });

    expect(res.status).toBe(403);
    // Not merely "returns 403": a quote that still ran would have priced a
    // booking, and told an unauthorised caller what a coupon is worth.
    expect(quoteWalkInBookingMock).not.toHaveBeenCalled();
  });

  it("returns the priced quote for the submitted selection", async () => {
    const res = await post({ ...SELECTION, redeemCode: "WEEKEND20" });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ subTotal: 24, total: 20 });
  });

  it("answers a rejected code with its reason and a 422", async () => {
    // The drawer shows this string beside the promo field verbatim, so it has
    // to survive the trip rather than being flattened to a generic failure.
    quoteWalkInBookingMock.mockRejectedValue(
      new BookingError("That code has expired.", 422),
    );

    const res = await post({ ...SELECTION, redeemCode: "OLD" });

    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toEqual({ error: "That code has expired." });
  });

  it("rejects a selection the booking schema wouldn't accept", async () => {
    const res = await post({ ...SELECTION, hours: [] });

    expect(res.status).toBe(400);
    expect(quoteWalkInBookingMock).not.toHaveBeenCalled();
  });
});
