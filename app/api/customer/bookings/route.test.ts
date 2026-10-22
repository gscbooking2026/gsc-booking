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
  notifyMock,
  listMock,
  listInScopeMock,
} = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  createCustomerBookingMock: vi.fn(),
  createBookingPaymentMock: vi.fn(),
  expireStaleBookingHoldsMock: vi.fn(),
  notifyMock: vi.fn(),
  listMock: vi.fn(),
  listInScopeMock: vi.fn(),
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
  return {
    ...actual,
    createCustomerBooking: createCustomerBookingMock,
    listCustomerBookings: listMock,
    listCustomerBookingsInScope: listInScopeMock,
  };
});

vi.mock("@/lib/core/payments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/payments")>();
  return {
    ...actual,
    createBookingPayment: createBookingPaymentMock,
    expireStaleBookingHolds: expireStaleBookingHoldsMock,
  };
});

vi.mock("@/lib/core/booking-notice", () => ({ notifyBookingConfirmed: notifyMock }));

const { GET, POST } = await import("./route");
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

function get(query = "") {
  return GET(new NextRequest(`http://localhost/api/customer/bookings${query}`));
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

describe("POST /api/customer/bookings — bankDue 0 (credits/promo cover it all)", () => {
  it("always runs the waterfall (paymentMethod: 'aba' internally) and never calls createBookingPayment when nothing is owed", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "paid",
      subTotal: 20, discountTotal: 0, total: 20,
      creditApplied: 20, bankDue: 0,
    });

    const res = await post(bookingBody());
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(createCustomerBookingMock).toHaveBeenCalledWith(
      expect.objectContaining({ courtId: "1" }),
      BigInt(42),
      { paymentMethod: "aba" },
    );
    expect(createBookingPaymentMock).not.toHaveBeenCalled();
    expect(body).toEqual({
      booking: { id: "101", no: "GSC-0001" },
      breakdown: { total: 20, discount: 0, creditApplied: 20, bankDue: 0 },
    });
  });

  it("treats a paymentMethod sent by the client as a no-op (it's not part of the schema any more)", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "paid",
      subTotal: 20, discountTotal: 0, total: 20,
      creditApplied: 20, bankDue: 0,
    });

    await post(bookingBody({ paymentMethod: "credits" }));

    expect(createBookingPaymentMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/customer/bookings — ABA path (bankDue > 0)", () => {
  it("holds the booking, then opens a checkout, and returns tranId/checkout fields plus the booking and breakdown", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101),
      no: "GSC-0001",
      status: "pending",
      subTotal: 20,
      discountTotal: 0,
      total: 20,
      creditApplied: 0,
      bankDue: 20,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-260915-TESTMOCK",
      amount: 20,
      expiresAt: new Date("2026-09-15T12:10:00.000Z"),
      qrString: "00020101021230510016abaakhppxxx@abaa",
      checkoutQrUrl: "https://checkout-sandbox.payway.com.kh/eyJxcl9zdHJpbmci",
      abapayDeeplink: "abamobilebank://ababank.com?type=payway&qrcode=0002",
    });

    const res = await post(bookingBody({ paymentOption: "abapay_khqr_deeplink" }));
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
      breakdown: { total: 20, discount: 0, creditApplied: 0, bankDue: 20 },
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
      creditApplied: 0,
      bankDue: 20,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-1",
      amount: 20,
      expiresAt: new Date("2026-09-15T12:10:00.000Z"),
      qrString: "00020101021230510016abaakhppxxx@abaa",
      checkoutQrUrl: "https://checkout-sandbox.payway.com.kh/eyJxcl9zdHJpbmci",
      abapayDeeplink: "abamobilebank://ababank.com?type=payway&qrcode=0002",
    });

    const res = await post(bookingBody({ paymentOption: "abapay_khqr_deeplink" }));
    const body = await res.json();

    expect(Object.keys(body.payment).sort()).toEqual(["expiresAt", "tranId"]);
    expect(body.payment).not.toHaveProperty("checkoutUrl");
    expect(body.payment).not.toHaveProperty("checkoutQrUrl");
    expect(body.payment).not.toHaveProperty("qrString");
    expect(body.payment).not.toHaveProperty("abapayDeeplink");
  });

  it("never lets the client set an amount — createBookingPayment is called with bankDue, not a client-supplied number", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101),
      no: "GSC-0001",
      status: "pending",
      subTotal: 20,
      discountTotal: 0,
      total: 20,
      creditApplied: 0,
      bankDue: 20,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-1",
      amount: 20,
      expiresAt: new Date(),
      checkoutQrUrl: "https://qr",
    });

    // A hand-written request trying to smuggle an amount through.
    await post(bookingBody({ paymentOption: "abapay_khqr", amount: 0.01 }));

    const [, paymentArg] = createBookingPaymentMock.mock.calls[0];
    expect(paymentArg).toEqual({ paymentOption: "abapay_khqr", amount: 20 });
  });

  // paymentOption used to be required whenever the (client-chosen)
  // paymentMethod was "aba", 400-ing otherwise. The client no longer chooses
  // a method, and can't know ahead of time whether bankDue will be positive,
  // so paymentOption is optional now and the route falls back to a sane
  // default whenever there's a remainder to charge.
  it("defaults paymentOption to abapay_khqr when the client omits it and bankDue > 0", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101),
      no: "GSC-0001",
      status: "pending",
      subTotal: 20,
      discountTotal: 0,
      total: 20,
      creditApplied: 0,
      bankDue: 20,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-1",
      amount: 20,
      expiresAt: new Date("2026-09-15T12:10:00.000Z"),
    });

    const res = await post(bookingBody());

    expect(res.status).toBe(201);
    expect(createBookingPaymentMock).toHaveBeenCalledWith(
      expect.anything(),
      { paymentOption: "abapay_khqr", amount: 20 },
      BigInt(42),
    );
  });

  it("calls expireStaleBookingHolds opportunistically so stale holds free up before claiming a slot", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "paid",
      subTotal: 20, discountTotal: 0, total: 20,
      creditApplied: 20, bankDue: 0,
    });

    await post(bookingBody());

    expect(expireStaleBookingHoldsMock).toHaveBeenCalledTimes(1);
  });

  // I5: the waterfall (lib/core/bookings.ts) routes a $0 booking (a coupon
  // covering the whole cost) to bankDue === 0 regardless of what the client
  // sends. The route must key createBookingPayment on bankDue, not on a
  // client-requested paymentMethod, or a zero-value ABA checkout would still
  // be attempted and rejected by PayWay after the booking (and its court
  // hold) already exist.
  it("never calls createBookingPayment for a zero-total booking, even when the client sends a paymentMethod", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101),
      no: "GSC-0001",
      status: "paid",
      subTotal: 20,
      discountTotal: 20,
      total: 0,
      creditApplied: 0,
      bankDue: 0,
    });

    const res = await post(bookingBody({ paymentMethod: "aba", paymentOption: "abapay_khqr" }));
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(createBookingPaymentMock).not.toHaveBeenCalled();
    expect(body).toEqual({
      booking: { id: "101", no: "GSC-0001" },
      breakdown: { total: 0, discount: 20, creditApplied: 0, bankDue: 0 },
    });
  });
});

describe("POST /api/customer/bookings — the credits waterfall", () => {
  /* The client no longer chooses. It cannot: the balance that decides is read
   * server-side, inside the booking transaction. */
  it("ignores a paymentMethod sent by the client", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "pending",
      subTotal: 24, discountTotal: 0, total: 24,
      creditApplied: 15, bankDue: 9,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-1", amount: 9, expiresAt: new Date("2026-09-17T12:10:00.000Z"),
    });

    await post(bookingBody({ paymentMethod: "credits", paymentOption: "abapay_khqr_deeplink" }));

    // Called for the remainder, regardless of what the client asked for.
    expect(createBookingPaymentMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ amount: 9 }),
      BigInt(42),
    );
  });

  it("returns the breakdown the server actually applied", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "pending",
      subTotal: 24, discountTotal: 0, total: 24,
      creditApplied: 15, bankDue: 9,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-1", amount: 9, expiresAt: new Date("2026-09-17T12:10:00.000Z"),
    });

    const body = await (await post(bookingBody({ paymentOption: "abapay_khqr_deeplink" }))).json();

    expect(body.breakdown).toEqual({ total: 24, discount: 0, creditApplied: 15, bankDue: 9 });
  });

  /* Credits covered everything: no checkout, and the response keeps the shape
   * the credits path has always returned. */
  it("opens no checkout when nothing is owed to the bank", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "paid",
      subTotal: 24, discountTotal: 0, total: 24,
      creditApplied: 24, bankDue: 0,
    });

    const body = await (await post(bookingBody({ paymentOption: "abapay_khqr_deeplink" }))).json();

    expect(createBookingPaymentMock).not.toHaveBeenCalled();
    expect(body.payment).toBeUndefined();
  });
});

describe("POST /api/customer/bookings — payWith", () => {
  const confirmed = {
    id: BigInt(101), no: "GSC-0001", status: "paid",
    subTotal: 20, discountTotal: 0, total: 20,
    creditApplied: 20, bankDue: 0,
  };

  it.each(["credits", "khqr"] as const)("passes the customer's pick (%s) through to the waterfall", async (payWith) => {
    createCustomerBookingMock.mockResolvedValue(confirmed);

    await post(bookingBody({ payWith }));

    expect(createCustomerBookingMock).toHaveBeenCalledWith(
      expect.anything(),
      BigInt(42),
      { paymentMethod: "aba", payWith },
    );
  });

  it("leaves it out when the client sends none, keeping the automatic rule", async () => {
    createCustomerBookingMock.mockResolvedValue(confirmed);

    await post(bookingBody());

    expect(createCustomerBookingMock.mock.calls[0][2]).toStrictEqual({ paymentMethod: "aba" });
  });

  it("rejects an unknown pick with a 400", async () => {
    const res = await post(bookingBody({ payWith: "cash" }));

    expect(res.status).toBe(400);
    expect(createCustomerBookingMock).not.toHaveBeenCalled();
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
      creditApplied: 0,
      bankDue: 20,
    });
    createBookingPaymentMock.mockRejectedValue(
      new PaymentError("Could not reach the payment gateway. Please try again.", 502),
    );

    const res = await post(bookingBody({ paymentOption: "abapay_khqr" }));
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

// The receipt screen names the promo and what it took off. The code itself is
// the client's (it sent it, and a promo the waterfall refuses throws before
// any receipt is reached), but the AMOUNT has to be the server's: the quote
// the customer saw at APPLY and the discount actually applied are computed at
// different moments against a re-read price, and only the second one was
// charged. So `breakdown.discount` is `booking.discountTotal`, never anything
// the client believed.
describe("POST /api/customer/bookings — breakdown.discount", () => {
  it("reports the server's discountTotal on the zero-bank path", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "paid",
      subTotal: 20, discountTotal: 4, total: 16,
      creditApplied: 16, bankDue: 0,
    });

    const body = await (await post(bookingBody())).json();

    expect(body.breakdown).toEqual({
      total: 16,
      discount: 4,
      creditApplied: 16,
      bankDue: 0,
    });
  });

  it("reports the server's discountTotal on the ABA path too", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "pending",
      subTotal: 20, discountTotal: 4, total: 16,
      creditApplied: 0, bankDue: 16,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-260915-TESTMOCK",
      expiresAt: new Date("2026-09-15T12:10:00.000Z"),
    });

    const body = await (await post(bookingBody())).json();

    expect(body.breakdown).toEqual({
      total: 16,
      discount: 4,
      creditApplied: 0,
      bankDue: 16,
    });
  });

  it("does not report the client's figure when the server discounted something else", async () => {
    // The whole point of sourcing this server-side: a coupon re-evaluated at
    // booking time against a re-read price can take off less than the quote
    // said. The receipt must show what was actually taken off.
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "paid",
      subTotal: 20, discountTotal: 2.5, total: 17.5,
      creditApplied: 17.5, bankDue: 0,
    });

    const body = await (await post(bookingBody())).json();

    expect(body.breakdown.discount).toBe(2.5);
  });

  it("is 0, not absent, when no promo was applied", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "paid",
      subTotal: 20, discountTotal: 0, total: 20,
      creditApplied: 20, bankDue: 0,
    });

    const body = await (await post(bookingBody())).json();

    expect(body.breakdown.discount).toBe(0);
  });
});

/* A booking the promo + credits fully covered is confirmed in the request
 * itself, so the Telegram confirmation is sent here. One with a bank
 * remainder is still waiting for ABA — settlePayment sends its message. */
describe("POST /api/customer/bookings — Telegram confirmation", () => {
  beforeEach(() => {
    notifyMock.mockReset();
  });

  it("notifies when credits covered the whole booking", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "paid",
      subTotal: 20, discountTotal: 0, total: 20, creditApplied: 20, bankDue: 0,
    });

    const res = await post(bookingBody());

    expect(res.status).toBe(201);
    expect(notifyMock).toHaveBeenCalledWith(BigInt(101));
  });

  it("does not notify while an ABA payment is still due", async () => {
    createCustomerBookingMock.mockResolvedValue({
      id: BigInt(101), no: "GSC-0001", status: "pending",
      subTotal: 20, discountTotal: 0, total: 20, creditApplied: 0, bankDue: 20,
    });
    createBookingPaymentMock.mockResolvedValue({
      tranId: "GSC-1", amount: 20, expiresAt: new Date("2026-09-25T12:10:00.000Z"),
    });

    await post(bookingBody());

    expect(notifyMock).not.toHaveBeenCalled();
  });
});

/* Booking modifications (2026-09-26): each booking says whether the customer
 * may change it now, how many changes are used, and why not. */
describe("GET /api/customer/bookings — modify eligibility", () => {
  function listed(over: Record<string, unknown> = {}) {
    return {
      id: BigInt(101),
      no: "GSC-1",
      status: "paid",
      total: 24,
      peopleCount: 1,
      createdBy: null,
      modifiedFromId: null,
      modificationCount: 1,
      courtId: BigInt(5),
      court: { code: "C1", branchId: BigInt(2), courtTypeId: BigInt(8), courtType: { name: "Pickleball" }, branch: { name: "Main" }, sports: [] },
      subTotal: 24,
      discountTotal: 0,
      coupon: null,
      paymentMethod: { code: "khqr" },
      paymentAllocations: [],
      creditHistoryLogs: [],
      // Far in the future → outside the 2 h window.
      bookingSlots: [{ slotDate: new Date("2099-01-01T00:00:00.000Z"), hour: new Date("1970-01-01T18:00:00.000Z") }],
      ...over,
    };
  }

  it("lists every method of a split payment once, for the ticket footer", async () => {
    listMock.mockResolvedValue([
      listed({
        paymentMethod: { code: "credits" },
        paymentAllocations: [
          { paymentMethod: { code: "credits" } },
          { paymentMethod: { code: "khqr" } },
          { paymentMethod: { code: "credits" } },
        ],
      }),
    ]);
    const res = await get();
    const body = await res.json();
    expect(body.bookings[0].paidWith).toEqual(["credits", "khqr"]);
  });

  it("marks a changeable booking with its count", async () => {
    listMock.mockResolvedValue([listed()]);

    const body = await (await get()).json();

    expect(body.bookings[0]).toMatchObject({
      modificationCount: 1,
      canModify: true,
      modifyReason: null,
      // What the Modify screen prefills and filters availability on.
      courtId: "5",
      branchId: "2",
      courtTypeId: "8",
      date: "2099-01-01",
    });
  });

  it("gives the reason a booking can't be changed", async () => {
    listMock.mockResolvedValue([listed({ modificationCount: 2 })]);

    const body = await (await get()).json();

    expect(body.bookings[0]).toMatchObject({
      canModify: false,
      modifyReason: "This booking has already been changed twice.",
    });
  });

  /* My Bookings' tabs (2026-10-21): Upcoming whole, Past one page at a time. */
  it("sends one page of Past with the total, in the same booking shape", async () => {
    listInScopeMock.mockResolvedValue({
      bookings: [listed()],
      total: 134,
      chains: { "101": [listed()] },
    });

    const body = await (await get("?scope=past&offset=20&limit=20")).json();

    expect(listInScopeMock).toHaveBeenCalledWith(expect.any(BigInt), "past", {
      skip: 20,
      take: 20,
    });
    expect(body.total).toBe(134);
    expect(body.bookings[0]).toMatchObject({ id: "101", courtCode: "C1" });
  });

  it("sends every Upcoming booking, unpaged", async () => {
    listInScopeMock.mockResolvedValue({ bookings: [], total: 0, chains: {} });

    await get("?scope=upcoming");

    expect(listInScopeMock).toHaveBeenCalledWith(
      expect.any(BigInt),
      "upcoming",
      undefined,
    );
  });

  it("refuses an unknown scope", async () => {
    const res = await get("?scope=everything");

    expect(res.status).toBe(400);
    expect(listInScopeMock).not.toHaveBeenCalled();
  });

  // Ticket money over the chain (2026-10-16).
  describe("a changed booking", () => {
    // A: $15 paid by KHQR, replaced. B: $20 = $15 carried + $5 Credit.
    const old = () =>
      listed({
        id: BigInt(101),
        status: "cancelled",
        modificationCount: 0,
        total: 15,
        paymentMethod: { code: "khqr" },
        paymentAllocations: [],
        creditHistoryLogs: [],
      });
    const current = () =>
      listed({
        id: BigInt(202),
        modifiedFromId: BigInt(101),
        modificationCount: 1,
        total: 20,
        paymentAllocations: [
          { paymentMethod: { code: "carried" } },
          { paymentMethod: { code: "credits" } },
        ],
        creditHistoryLogs: [{ amount: -5, action: "Booking modification" }],
      });
    const realCancel = () => listed({ id: BigInt(300), status: "cancelled", modifiedFromId: null });

    it("lists the current booking, keeps real cancellations, and maps the old id", async () => {
      listMock.mockResolvedValue([current(), realCancel(), old()]);

      const body = await (await get()).json();

      expect(body.bookings.map((b: { id: string }) => b.id)).toEqual(["202", "300"]);
      expect(body.replaced).toEqual({ "101": "202" });
    });

    it("combines how the chain was paid, without 'carried'", async () => {
      listMock.mockResolvedValue([current(), old()]);

      const [b] = (await (await get()).json()).bookings;

      expect(b.paidWith).toEqual(["khqr", "credits"]);
      expect(b.creditApplied).toBe(5);
      expect(b.no).toBe(old().no);
    });

    it("adds up the chain's money in My Bookings' paged tabs too", async () => {
      listInScopeMock.mockResolvedValue({
        bookings: [current()],
        total: 1,
        chains: { "202": [old(), current()] },
      });

      const [b] = (await (await get("?scope=upcoming")).json()).bookings;

      expect(b.paidWith).toEqual(["khqr", "credits"]);
      expect(b.creditApplied).toBe(5);
    });
  });
});
