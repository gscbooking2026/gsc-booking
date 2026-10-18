import { beforeEach, describe, expect, it, vi } from "vitest";

// C1: this route is the Mini App's resume hook — "do I have a top-up still
// waiting to settle?" — called on mount because the mobile checkout path
// hands off to the ABA app via `window.location.assign`, which can lose the
// only place a tranId was ever held (topup-sheet.tsx's component state).
// requireCustomer and the Prisma-backed helper are the two I/O boundaries;
// both are mocked so this exercises only the route's own logic — auth
// gating and the shape of what it hands back — same pattern as
// app/api/payments/aba/callback/route.test.ts.
const {
  requireCustomerMock,
  listOpenTopupMock,
  listOpenBookingMock,
  listOpenModificationMock,
  findFirstAllocationMock,
} = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  listOpenTopupMock: vi.fn(),
  listOpenBookingMock: vi.fn(),
  listOpenModificationMock: vi.fn(),
  findFirstAllocationMock: vi.fn(),
}));

vi.mock("@/lib/auth/customer-auth", () => ({
  requireCustomer: requireCustomerMock,
}));

vi.mock("@/lib/core/payments", () => ({
  listOpenTopupForCustomer: listOpenTopupMock,
  listOpenBookingPaymentForCustomer: listOpenBookingMock,
  listOpenModificationPaymentForCustomer: listOpenModificationMock,
}));

// Task 8: the route's own direct query for the split's credit half — see the
// route's comment on why this is read from the allocation row rather than
// inferred. Only `bookingPaymentAllocation.findFirst` is exercised here, so
// that's the only model this mock needs.
vi.mock("@/lib/prisma", () => ({
  prisma: {
    bookingPaymentAllocation: { findFirst: findFirstAllocationMock },
  },
}));

const { GET } = await import("./route");

const UNAUTHORIZED = new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });

const SESSION = { customerId: "42", telegramId: "1", name: "Test", creditBalance: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  // Default: nothing open on either side, so a test exercising one doesn't
  // have to know about the other. Default to "no pending credits allocation"
  // too, so a test about the top-up side (or an ABA-only booking payment)
  // doesn't have to know about the split lookup either.
  listOpenTopupMock.mockResolvedValue(null);
  listOpenBookingMock.mockResolvedValue(null);
  listOpenModificationMock.mockResolvedValue(null);
  findFirstAllocationMock.mockResolvedValue(null);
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
    expect(body).toEqual({ payment: null, bookingPayment: null, modificationPayment: null });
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
      modificationPayment: null,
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

  it("returns tranId, amount, the booking's id/no and creditApplied: 0 for an open, non-split booking payment, coerced to number", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });
    listOpenBookingMock.mockResolvedValue({
      tranId: "GSC-260915-ABCDEFGH",
      amount: { valueOf: () => 35 },
      bookingId: BigInt(101),
      booking: { id: BigInt(101), no: "GSC-0001" },
      expiresAt: new Date("2026-09-17T12:03:00.000Z"),
    });
    // A pure-ABA booking never gets a BookingPaymentAllocation row (see
    // lib/core/bookings.ts — it's only written when the booking split), so
    // the allocation lookup finds nothing.
    findFirstAllocationMock.mockResolvedValue(null);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.bookingPayment).toEqual({
      tranId: "GSC-260915-ABCDEFGH",
      amount: 35,
      bookingId: "101",
      bookingNo: "GSC-0001",
      creditApplied: 0,
      expiresAt: "2026-09-17T12:03:00.000Z",
    });
  });

  it("looks up the pending credits allocation scoped to the booking, filtered to pending + the credits method", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });
    listOpenBookingMock.mockResolvedValue({
      tranId: "GSC-260915-ABCDEFGH",
      amount: { valueOf: () => 15 },
      bookingId: BigInt(101),
      booking: { id: BigInt(101), no: "GSC-0001" },
    });
    findFirstAllocationMock.mockResolvedValue({ amount: { valueOf: () => 20 } });

    await GET();

    expect(findFirstAllocationMock).toHaveBeenCalledWith({
      where: {
        bookingId: BigInt(101),
        status: "pending",
        paymentMethod: { code: "credits" },
      },
      select: { amount: true },
    });
  });

  it("returns creditApplied from the allocation's amount for a split booking payment, coerced to number", async () => {
    // Task 4's split write: the booking's total was $35, $20 of it credits,
    // $15 left as this open ABA payment — creditApplied must come from the
    // allocation row, not from `booking.total - payment.amount` (this test
    // doesn't even give the route a booking total to infer from).
    requireCustomerMock.mockResolvedValue({ session: SESSION });
    listOpenBookingMock.mockResolvedValue({
      tranId: "GSC-260915-ABCDEFGH",
      amount: { valueOf: () => 15 },
      bookingId: BigInt(101),
      booking: { id: BigInt(101), no: "GSC-0001" },
      expiresAt: new Date("2026-09-17T12:03:00.000Z"),
    });
    findFirstAllocationMock.mockResolvedValue({ amount: { valueOf: () => 20 } });

    const res = await GET();
    const body = await res.json();

    expect(body.bookingPayment).toEqual({
      tranId: "GSC-260915-ABCDEFGH",
      amount: 15,
      bookingId: "101",
      bookingNo: "GSC-0001",
      creditApplied: 20,
      expiresAt: "2026-09-17T12:03:00.000Z",
    });
  });

  it("never queries the allocation table when there is no open booking payment to resume", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });
    listOpenBookingMock.mockResolvedValue(null);

    await GET();

    expect(findFirstAllocationMock).not.toHaveBeenCalled();
  });
});

// `Payment.expiresAt` is nullable in the schema, though createBookingPayment
// always sets one. The client uses this to drop a resume prompt that goes
// stale while it is on screen, so an absent expiry must arrive as null rather
// than as an invented date — the client then simply keeps showing the offer,
// which is what the server already vouched for by returning the row at all.
describe("GET /api/customer/payments/open — expiresAt", () => {
  it("passes the expiry through as an ISO string", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });
    listOpenBookingMock.mockResolvedValue({
      tranId: "GSC-260915-ABCDEFGH",
      amount: { valueOf: () => 35 },
      bookingId: BigInt(101),
      booking: { id: BigInt(101), no: "GSC-0001" },
      expiresAt: new Date("2026-09-17T12:03:00.000Z"),
    });

    const body = await (await GET()).json();

    expect(body.bookingPayment.expiresAt).toBe("2026-09-17T12:03:00.000Z");
  });

  it("reports null, not a fabricated date, when the row has no expiry", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });
    listOpenBookingMock.mockResolvedValue({
      tranId: "GSC-260915-ABCDEFGH",
      amount: { valueOf: () => 35 },
      bookingId: BigInt(101),
      booking: { id: BigInt(101), no: "GSC-0001" },
      expiresAt: null,
    });

    const body = await (await GET()).json();

    expect(body.bookingPayment.expiresAt).toBeNull();
  });
});

describe("GET /api/customer/payments/open — modificationPayment", () => {
  it("scopes the change-payment lookup to the authenticated customer's id", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });

    await GET();

    expect(listOpenModificationMock).toHaveBeenCalledWith(BigInt(42));
  });

  it("returns an open change payment apart from bookingPayment, coerced to strings/numbers", async () => {
    requireCustomerMock.mockResolvedValue({ session: SESSION });
    listOpenModificationMock.mockResolvedValue({
      tranId: "GSC-260929-MODIFYAA",
      amount: { valueOf: () => 18 },
      bookingId: BigInt(323),
      booking: { id: BigInt(323), no: "GSC-0295" },
      expiresAt: new Date("2026-09-29T03:00:00.000Z"),
    });

    const body = await (await GET()).json();

    expect(body.bookingPayment).toBeNull();
    expect(body.modificationPayment).toEqual({
      tranId: "GSC-260929-MODIFYAA",
      amount: 18,
      bookingId: "323",
      bookingNo: "GSC-0295",
      expiresAt: "2026-09-29T03:00:00.000Z",
    });
  });
});
