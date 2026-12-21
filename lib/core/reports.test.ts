import { beforeEach, describe, expect, it, vi } from "vitest";

// I4: getCustomerPaymentReport's only I/O boundary is Prisma — mocked here so
// the where-clause it builds (the thing this fix actually changes) can be
// asserted directly, the same mocked-boundary style as lib/core/payments.test.ts.
const { paymentDb, customerDb, couponDb } = vi.hoisted(() => ({
  paymentDb: { findMany: vi.fn() },
  customerDb: { findMany: vi.fn() },
  couponDb: { findMany: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { payment: paymentDb, customer: customerDb, coupon: couponDb },
}));

const { LISTED_BOOKING_WHERE } = await import("./booking-list");
const { getCustomerPaymentReport, getCustomerBookingReport, getCouponUsageReport } = await import("./reports");

describe("getCustomerPaymentReport — I4: only confirmed payments count", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scopes the query to status: 'confirmed', alongside any date/method filters", async () => {
    paymentDb.findMany.mockResolvedValue([]);

    await getCustomerPaymentReport({});

    expect(paymentDb.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: "confirmed" }),
      }),
    );
  });

  it("keeps the status filter alongside an explicit date range and method", async () => {
    paymentDb.findMany.mockResolvedValue([]);
    const dateFrom = new Date("2026-09-01T00:00:00.000Z");
    const dateTo = new Date("2026-09-30T23:59:59.999Z");

    await getCustomerPaymentReport({ dateFrom, dateTo, method: "khqr" });

    expect(paymentDb.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: "confirmed",
          createdAt: { gte: dateFrom, lte: dateTo },
          paymentMethod: { code: "khqr" },
        },
      }),
    );
  });
});

describe("getCustomerBookingReport", () => {
  it("counts every booking but failed ones, and spends only paid and completed ones", async () => {
    customerDb.findMany.mockResolvedValue([
      {
        id: BigInt(7),
        name: "Dara",
        bookings: [
          { id: BigInt(202), status: "paid", total: 20 },
          { id: BigInt(300), status: "cancelled", total: 10 },
        ],
      },
    ]);

    const [row] = await getCustomerBookingReport();

    expect(row).toMatchObject({ totalBookings: 2, confirmed: 1, cancelled: 1, totalSpent: 20 });
    expect(customerDb.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: { bookings: { where: LISTED_BOOKING_WHERE } },
      }),
    );
  });
});

describe("getCouponUsageReport", () => {
  it("reads every redemption of each coupon", async () => {
    couponDb.findMany.mockResolvedValue([]);

    await getCouponUsageReport();

    expect(couponDb.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          redemptions: true,
        }),
      }),
    );
  });
});
