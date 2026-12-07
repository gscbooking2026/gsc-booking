import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  bookingFindUnique: vi.fn(),
  bookingFindMany: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    booking: { findUnique: db.bookingFindUnique, findMany: db.bookingFindMany },
    user: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

const { getBooking, listBookingChainMoney } = await import("./bookings");

beforeEach(() => {
  vi.resetAllMocks();
  db.bookingFindMany.mockResolvedValue([]);
});

/* A split's credit part is the booking's own ledger debits, so getBooking
 * reads them with the booking. */
describe("getBooking — credit ledger", () => {
  it("returns the booking's own ledger, newest first", async () => {
    const logs = [{ id: BigInt(1), amount: "-13.00" }];
    db.bookingFindUnique.mockResolvedValue({
      id: BigInt(101),
      createdBy: null,
      updatedBy: null,
      creditHistoryLogs: logs,
    });

    const booking = await getBooking(BigInt(101));

    expect(db.bookingFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: BigInt(101) },
        include: expect.objectContaining({
          creditHistoryLogs: { orderBy: { createdAt: "desc" } },
        }),
      }),
    );
    expect(booking?.creditHistoryLogs).toBe(logs);
  });

  it("returns null for a booking that doesn't exist", async () => {
    db.bookingFindUnique.mockResolvedValue(null);

    await expect(getBooking(BigInt(9))).resolves.toBeNull();
  });
});

describe("getBooking — payments", () => {
  it("lists a shared payment with this booking's share of it", async () => {
    db.bookingFindUnique.mockResolvedValue({
      id: BigInt(602),
      createdBy: null,
      updatedBy: null,
      paymentBookings: [
        {
          allocateAmount: "24",
          payment: {
            id: BigInt(9),
            paymentMethod: { name: "KHQR" },
            amount: "48",
            status: "confirmed",
            createdAt: new Date("2026-12-04T01:00:00Z"),
          },
        },
      ],
    });

    const booking = await getBooking(BigInt(602));

    expect(booking?.payments[0]).toMatchObject({
      id: BigInt(9),
      amount: "48",
      allocateAmount: "24",
      status: "confirmed",
    });
  });

  // Deploy window: a payment old code wrote has payments.booking_id and no
  // payment_bookings row — it still shows, its whole amount as the share.
  it("lists a confirmed payment that has no payment_bookings row at its full amount", async () => {
    db.bookingFindUnique.mockResolvedValue({
      id: BigInt(601),
      createdBy: null,
      updatedBy: null,
      paymentBookings: [],
      payments: [
        {
          id: BigInt(10),
          paymentMethod: { name: "KHQR" },
          amount: "20",
          status: "confirmed",
          createdAt: new Date("2026-12-04T01:00:00Z"),
        },
      ],
    });

    const booking = await getBooking(BigInt(601));

    expect(db.bookingFindUnique.mock.calls[0][0].include.payments).toEqual({
      where: { purpose: "booking", status: "confirmed", paymentBookings: { none: {} } },
      include: { paymentMethod: true },
    });
    expect(booking?.payments).toHaveLength(1);
    expect(booking?.payments[0]).toMatchObject({
      id: BigInt(10),
      amount: "20",
      allocateAmount: "20",
      status: "confirmed",
    });
  });
});

describe("getBooking — versions", () => {
  const row = (id: number, status: string, modifiedCount: number, hour: string) => ({
    id: BigInt(id),
    no: "BK-1",
    status,
    modifiedCount,
    total: "15.00",
    createdAt: new Date("2026-11-10T01:00:00Z"),
    court: { code: "A2" },
    bookingSlots: [
      { slotDate: new Date("2026-11-15T00:00:00Z"), hour: new Date(`1970-01-01T${hour}:00Z`) },
    ],
  });

  // A replaced row as the DB holds it: its slots were freed by the change, and
  // the session it held is kept in previous_session.
  const replaced = (id: number, modifiedCount: number, code: string, hours: string[]) => ({
    id: BigInt(id),
    no: "BK-1",
    status: "modified",
    modifiedCount,
    total: "15.00",
    createdAt: new Date("2026-11-10T01:00:00Z"),
    court: { code },
    bookingSlots: [],
    previousSession: { courtId: "1", courtCode: code, date: "2026-11-14", hours },
  });

  it("returns the chain oldest first", async () => {
    db.bookingFindUnique.mockResolvedValue({
      id: BigInt(2),
      no: "BK-1",
      customerId: BigInt(5),
      createdBy: null,
      updatedBy: null,
    });
    // bookingChainIdsTx's own read, then the version rows (returned out of order).
    db.bookingFindMany
      .mockResolvedValueOnce([{ id: BigInt(1) }, { id: BigInt(2) }])
      .mockResolvedValueOnce([row(2, "paid", 1, "18:00"), replaced(1, 0, "A1", ["17:00", "17:30"])]);

    const booking = await getBooking(BigInt(2));

    expect(booking?.versions).toEqual([
      expect.objectContaining({ id: BigInt(1), status: "modified", courtCode: "A1", hours: ["17:00", "17:30"], date: "2026-11-14", modifiedCount: 0 }),
      expect.objectContaining({ id: BigInt(2), status: "paid", hours: ["18:00"], total: "15.00", modifiedCount: 1 }),
    ]);
  });

  it("a replaced row without previous_session shows no date or hours", async () => {
    db.bookingFindUnique.mockResolvedValue({
      id: BigInt(2), no: "BK-1", customerId: BigInt(5), createdBy: null, updatedBy: null,
    });
    db.bookingFindMany
      .mockResolvedValueOnce([{ id: BigInt(1) }, { id: BigInt(2) }])
      .mockResolvedValueOnce([
        row(2, "paid", 1, "18:00"),
        { ...replaced(1, 0, "A1", ["17:00"]), previousSession: null },
      ]);

    const booking = await getBooking(BigInt(2));

    expect(booking?.versions[0]).toMatchObject({ id: BigInt(1), date: null, hours: [] });
  });
});

describe("listBookingChainMoney", () => {
  it("doesn't query when no listed booking was changed", async () => {
    const out = await listBookingChainMoney(BigInt(7), [{ no: "BK-1", modifiedCount: 0 }]);
    expect(out.size).toBe(0);
    expect(db.bookingFindMany).not.toHaveBeenCalled();
  });

  it("one query for every changed booking's chain, grouped by no", async () => {
    db.bookingFindMany.mockResolvedValue([
      { no: "BK-1", creditHistoryLogs: [{ amount: "-15.00", action: "Booking payment" }], payments: [] },
      { no: "BK-1", creditHistoryLogs: [], payments: [{ paymentMethod: { code: "khqr" } }] },
      { no: "BK-2", creditHistoryLogs: [], payments: [{ paymentMethod: { code: "khqr" } }] },
      { no: "BK-2", creditHistoryLogs: [], payments: [{ paymentMethod: { code: "khqr" } }] },
    ]);

    const out = await listBookingChainMoney(BigInt(7), [
      { no: "BK-1", modifiedCount: 1 },
      { no: "BK-2", modifiedCount: 2 },
      { no: "BK-3", modifiedCount: 0 },
    ]);

    expect(db.bookingFindMany).toHaveBeenCalledTimes(1);
    expect(db.bookingFindMany.mock.calls[0][0].where).toEqual({
      customerId: BigInt(7),
      no: { in: ["BK-1", "BK-2"] },
      status: { not: "failed" },
    });
    expect(db.bookingFindMany.mock.calls[0][0].select.payments.where).toEqual({
      purpose: "booking",
      status: "confirmed",
    });
    expect(out.get("BK-1")).toEqual({
      ledger: [{ amount: "-15.00", action: "Booking payment" }],
      bankCodes: ["khqr"],
    });
    expect(out.get("BK-2")).toEqual({ ledger: [], bankCodes: ["khqr"] });
    expect(out.has("BK-3")).toBe(false);
  });

  it("finds a payment shared by a multi-court group through payment_bookings", async () => {
    // 602's KHQR payment sits on 601 (payments.booking_id), so only its
    // payment_bookings row leads to it.
    db.bookingFindMany.mockResolvedValue([
      {
        no: "BK-602",
        creditHistoryLogs: [],
        payments: [],
        paymentBookings: [{ payment: { paymentMethod: { code: "khqr" } } }],
      },
    ]);

    const out = await listBookingChainMoney(BigInt(7), [{ no: "BK-602", modifiedCount: 1 }]);

    expect(db.bookingFindMany.mock.calls[0][0].select.paymentBookings.where).toEqual({
      payment: { purpose: "booking", status: "confirmed" },
    });
    expect(out.get("BK-602")).toEqual({ ledger: [], bankCodes: ["khqr"] });
  });
});
