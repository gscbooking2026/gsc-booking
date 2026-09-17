import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// This route's two write-side I/O boundaries — createCustomerBooking and
// createBookingPayment — are mocked; BookingError, PaymentError and the real
// customerBookingInputSchema are kept real via importOriginal (same pattern
// as app/api/payments/aba/callback/route.test.ts) so the route's actual
// error-shape handling and input validation are exercised, not stood in for.
const {
  requireCustomerMock,
  createCustomerBookingMock,
  createBookingPaymentMock,
  expireStaleBookingHoldsMock,
} = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  createCustomerBookingMock: vi.fn(),
  createBookingPaymentMock: vi.fn(),
  expireStaleBookingHoldsMock: vi.fn(),
}));

// lib/core/bookings.ts (transitively, via lib/core/customers.ts and
// lib/core/court-slots.ts) imports the real Prisma client at module scope —
// stub it out so pulling in the real module via importOriginal below doesn't
// try to construct a real PrismaClient.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

vi.mock("@/lib/auth/customer-auth", () => ({
  requireCustomer: requireCustomerMock,
}));

vi.mock("@/lib/core/bookings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/bookings")>();
  return { ...actual, createCustomerBooking: createCustomerBookingMock };
});

vi.mock("@/lib/core/payments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/payments")>();
  return {
    ...actual,
    createBookingPayment: createBookingPaymentMock,
    expireStaleBookingHolds: expireStaleBookingHoldsMock,
  };
});

const { POST } = await import("./route");
const { BookingError } = await import("@/lib/core/bookings");
const { PaymentError } = await import("@/lib/core/payments");

const SESSION = { customerId: "42", telegramId: "1", name: "Test", creditBalance: 0 };

function bookingBody(overrides: Record<string, unknown> = {}) {
  return {
    courtId: "1",
    date: "2026-09-20",
    hours: ["18:00"],
    pricingMode: "full_court",
    peopleCount: 1,
    ...overrides,
  };
}

function post(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/customer/bookings", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  requireCustomerMock.mockResolvedValue({ session: SESSION });
  expireStaleBookingHoldsMock.mockResolvedValue({ count: 0 });
});

describe("POST /api/customer/bookings — credits path (default, unchanged)", () => {
  it("calls createCustomerBooking with no paymentMethod when the body omits it, and never calls createBookingPayment", async () => {
    createCustomerBookingMock.mockResolvedValue({ id: BigInt(101), no: "GSC-0001", status: "confirmed" });

    const res = await post(bookingBody());
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(createCustomerBookingMock).toHaveBeenCalledWith(
      expect.objectContaining({ courtId: "1" }),
      BigInt(42),
      { paymentMethod: "credits" },
    );
    expect(createBookingPaymentMock).not.toHaveBeenCalled();
    expect(body).toEqual({ booking: { id: "101", no: "GSC-0001" } });
  });

  it("treats an explicit paymentMethod: 'credits' identically", async () => {
    createCustomerBookingMock.mockResolvedValue({ id: BigInt(101), no: "GSC-0001", status: "confirmed" });

    await post(bookingBody({ paymentMethod: "credits" }));

    expect(createBookingPaymentMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/customer/bookings — ABA path", () => {
  it("holds the booking, then opens a checkout, and returns tranId/checkout fields plus the booking", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101),
      no: "GSC-0001",
      status: "pending",
      subTotal: 20,
      discountTotal: 0,
      total: 20,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-260915-TESTMOCK",
      amount: 20,
      expiresAt: new Date("2026-09-15T12:10:00.000Z"),
      qrString: "00020101021230510016abaakhppxxx@abaa",
      checkoutQrUrl: "https://checkout-sandbox.payway.com.kh/eyJxcl9zdHJpbmci",
      abapayDeeplink: "abamobilebank://ababank.com?type=payway&qrcode=0002",
    });

    const res = await post(
      bookingBody({ paymentMethod: "aba", paymentOption: "abapay_khqr_deeplink" }),
    );
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(createCustomerBookingMock).toHaveBeenCalledWith(
      expect.objectContaining({ courtId: "1" }),
      BigInt(42),
      { paymentMethod: "aba" },
    );
    expect(createBookingPaymentMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: BigInt(101) }),
      { paymentOption: "abapay_khqr_deeplink", amount: 20 },
      BigInt(42),
    );
    expect(body).toEqual({
      booking: { id: "101", no: "GSC-0001" },
      payment: {
        tranId: "GSC-260915-TESTMOCK",
        expiresAt: "2026-09-15T12:10:00.000Z",
      },
    });
  });

  /* None of ABA's three hand-off values comes back to the Mini App any more.
   * The checkout page is reached by leaving the WebView entirely — the app
   * opens /pay/open?tranId, which looks the URL up on the Payment row — and a
   * URL sent here as well would be a second copy nothing reads, in the one
   * place it cannot be used (a custom scheme and an embedded checkout are
   * both dead inside Telegram's WebView). `qrString` stays out for the same
   * reason it always was: nothing on the booking path draws its own QR. */
  it("sends only the reference and the expiry — no checkout URL, deeplink or QR", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101),
      no: "GSC-0001",
      status: "pending",
      subTotal: 20,
      discountTotal: 0,
      total: 20,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-1",
      amount: 20,
      expiresAt: new Date("2026-09-15T12:10:00.000Z"),
      qrString: "00020101021230510016abaakhppxxx@abaa",
      checkoutQrUrl: "https://checkout-sandbox.payway.com.kh/eyJxcl9zdHJpbmci",
      abapayDeeplink: "abamobilebank://ababank.com?type=payway&qrcode=0002",
    });

    const res = await post(
      bookingBody({ paymentMethod: "aba", paymentOption: "abapay_khqr_deeplink" }),
    );
    const body = await res.json();

    expect(Object.keys(body.payment).sort()).toEqual(["expiresAt", "tranId"]);
    expect(body.payment).not.toHaveProperty("checkoutUrl");
    expect(body.payment).not.toHaveProperty("checkoutQrUrl");
    expect(body.payment).not.toHaveProperty("qrString");
    expect(body.payment).not.toHaveProperty("abapayDeeplink");
  });

  it("never lets the client set an amount — createBookingPayment is called with the booking, not a client-supplied number", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101),
      no: "GSC-0001",
      status: "pending",
      subTotal: 20,
      discountTotal: 0,
      total: 20,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-1",
      amount: 20,
      expiresAt: new Date(),
      checkoutQrUrl: "https://qr",
    });

    // A hand-written request trying to smuggle an amount through.
    await post(bookingBody({ paymentMethod: "aba", paymentOption: "abapay_khqr", amount: 0.01 }));

    const [bookingArg] = createBookingPaymentMock.mock.calls[0];
    expect(bookingArg).not.toHaveProperty("amount", 0.01);
  });

  it("rejects with 400 when paymentMethod is 'aba' but paymentOption is missing", async () => {
    const res = await post(bookingBody({ paymentMethod: "aba" }));

    expect(res.status).toBe(400);
    expect(createCustomerBookingMock).not.toHaveBeenCalled();
  });

  it("calls expireStaleBookingHolds opportunistically so stale holds free up before claiming a slot", async () => {
    createCustomerBookingMock.mockResolvedValue({ id: BigInt(101), no: "GSC-0001", status: "confirmed" });

    await post(bookingBody());

    expect(expireStaleBookingHoldsMock).toHaveBeenCalledTimes(1);
  });

  // I5: createCustomerBooking routes a $0 booking to the credits path
  // regardless of the requested paymentMethod (lib/core/bookings.ts) — it
  // comes back already `confirmed`, not `pending`. The route must key
  // createBookingPayment on the booking's actual status, not on the
  // client-requested paymentMethod, or a zero-value ABA checkout would still
  // be attempted and rejected by PayWay after the booking (and its court
  // hold) already exist.
  it("never calls createBookingPayment for a zero-total booking, even when paymentMethod: 'aba' was requested", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101),
      no: "GSC-0001",
      status: "confirmed",
      subTotal: 20,
      discountTotal: 20,
      total: 0,
    });

    const res = await post(bookingBody({ paymentMethod: "aba", paymentOption: "abapay_khqr" }));
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(createBookingPaymentMock).not.toHaveBeenCalled();
    expect(body).toEqual({ booking: { id: "101", no: "GSC-0001" } });
  });
});

describe("POST /api/customer/bookings — error mapping", () => {
  it("maps a BookingError (e.g. a taken slot) to its own status and message", async () => {
    createCustomerBookingMock.mockRejectedValue(new BookingError("That slot was just taken — pick another.", 409));

    const res = await post(bookingBody());
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error).toBe("That slot was just taken — pick another.");
  });

  it("maps a PaymentError from createBookingPayment (e.g. gateway unreachable) to its own status and message", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101),
      no: "GSC-0001",
      status: "pending",
      subTotal: 20,
      discountTotal: 0,
      total: 20,
    });
    createBookingPaymentMock.mockRejectedValue(
      new PaymentError("Could not reach the payment gateway. Please try again.", 502),
    );

    const res = await post(bookingBody({ paymentMethod: "aba", paymentOption: "abapay_khqr" }));
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body.error).toBe("Could not reach the payment gateway. Please try again.");
  });

  it("rejects when unauthenticated, before touching either mock", async () => {
    requireCustomerMock.mockResolvedValue({
      error: new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    });

    const res = await post(bookingBody());

    expect(res.status).toBe(401);
    expect(createCustomerBookingMock).not.toHaveBeenCalled();
  });
});
