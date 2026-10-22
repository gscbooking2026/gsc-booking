import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Same mocked-boundary shape as app/api/customer/bookings/route.test.ts: the
// one write boundary (createWalkInBooking) is stood in for, while BookingError
// and the real walkInBookingInputSchema come through importOriginal so the
// route's actual validation and error mapping are exercised rather than faked.
const { requireApiPermissionMock, createWalkInBookingMock, notifyMock } = vi.hoisted(() => ({
  requireApiPermissionMock: vi.fn(),
  createWalkInBookingMock: vi.fn(),
  notifyMock: vi.fn(),
}));

// lib/core/bookings.ts pulls in the real Prisma client at module scope.
// Mocking it also removes the BigInt.prototype.toJSON patch that module
// installs, so the stub booking below carries plain ids — what this file
// asserts is the wiring into createWalkInBooking, not response serialisation.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

vi.mock("@/lib/auth/admin-auth", () => ({
  requireApiPermission: requireApiPermissionMock,
}));

vi.mock("@/lib/core/bookings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/bookings")>();
  return { ...actual, createWalkInBooking: createWalkInBookingMock };
});

vi.mock("@/lib/core/booking-notice", () => ({ notifyBookingConfirmed: notifyMock }));

const { POST } = await import("./route");

function body(overrides: Record<string, unknown> = {}) {
  return {
    courtId: "1",
    date: "2026-09-20",
    hours: ["18:00"],
    pricingMode: "full_court",
    peopleCount: 1,
    customerId: "7",
    ...overrides,
  };
}

function post(payload: Record<string, unknown>) {
  return POST(
    new NextRequest("http://localhost/api/admin/bookings", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  );
}

describe("POST /api/admin/bookings — how the counter settled the booking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireApiPermissionMock.mockResolvedValue({ session: { userId: "3" } });
    createWalkInBookingMock.mockResolvedValue({ id: "1", no: "GSC-0001" });
  });

  it("spends the customer's credit when staff chose Credit", async () => {
    await post(body({ paymentMethod: "credits", remainderPaymentMethod: "cash" }));

    expect(createWalkInBookingMock).toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethod: "credits" }),
      BigInt(3),
      { counterSplitWithCredit: true, payLater: false },
    );
  });

  it("passes the credit amount staff chose through for the write path to judge", async () => {
    await post(
      body({ paymentMethod: "credits", creditAmount: 10, remainderPaymentMethod: "cash" }),
    );

    expect(createWalkInBookingMock).toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethod: "credits", creditAmount: 10 }),
      BigInt(3),
      { counterSplitWithCredit: true, payLater: false },
    );
  });

  it("400s a credit amount that isn't a number", async () => {
    const res = await post(body({ paymentMethod: "credits", creditAmount: "10" }));

    expect(res.status).toBe(400);
    expect(createWalkInBookingMock).not.toHaveBeenCalled();
  });

  /* Phone bookings: "Pay later" saves the booking pending (2026-09-25). */
  it("saves a Pay later booking as pending, charging nothing", async () => {
    await post(body({ paymentMethod: "pay_later" }));

    expect(createWalkInBookingMock).toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethod: "pay_later" }),
      BigInt(3),
      { counterSplitWithCredit: false, payLater: true },
    );
  });

  it("spends credit now and leaves the rest for later with credit + Pay later", async () => {
    await post(body({ paymentMethod: "credits", remainderPaymentMethod: "pay_later" }));

    expect(createWalkInBookingMock).toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethod: "credits", remainderPaymentMethod: "pay_later" }),
      BigInt(3),
      { counterSplitWithCredit: true, payLater: true },
    );
  });

  it("spends no credit for a cash booking", async () => {
    // The guard that keeps every ordinary walk-in exactly as it was: a cash or
    // KHQR booking must not reach the balance at all.
    await post(body({ paymentMethod: "cash" }));

    const options = createWalkInBookingMock.mock.calls[0][2];
    expect(options?.counterSplitWithCredit).toBeFalsy();
  });

  it("passes the promo code through for the write path to re-judge", async () => {
    await post(body({ redeemCode: "weekend20" }));

    expect(createWalkInBookingMock).toHaveBeenCalledWith(
      // Upper-cased by the shared schema, not by the drawer — a code typed in
      // lower case at the counter has to match one typed in upper case in the
      // Mini App.
      expect.objectContaining({ redeemCode: "WEEKEND20" }),
      BigInt(3),
      expect.anything(),
    );
  });
});

describe("POST /api/admin/bookings — branch group notice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireApiPermissionMock.mockResolvedValue({ session: { userId: "3" } });
    createWalkInBookingMock.mockResolvedValue({ id: "41", no: "GSC-0041" });
  });

  it("sends the new booking's notice once it is saved", async () => {
    const res = await post(body({ paymentMethod: "cash" }));
    expect(res.status).toBe(201);
    expect(notifyMock).toHaveBeenCalledWith("41");
  });

  it("sends nothing when the booking is refused", async () => {
    const { BookingError } = await import("@/lib/core/bookings");
    createWalkInBookingMock.mockRejectedValue(new BookingError("taken", 409));
    const res = await post(body({ paymentMethod: "cash" }));
    expect(res.status).toBe(409);
    expect(notifyMock).not.toHaveBeenCalled();
  });
});
