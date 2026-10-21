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

describe("getCustomerBookingReport — a changed booking counts once", () => {
  it("leaves replaced rows out of every count and the spend", async () => {
    customerDb.findMany.mockResolvedValue([
      {
        id: BigInt(7),
        name: "Dara",
        bookings: [
          { id: BigInt(101), status: "cancelled", total: 15, modifiedFromId: null },
          { id: BigInt(202), status: "paid", total: 20, modifiedFromId: BigInt(101) },
          { id: BigInt(300), status: "cancelled", total: 10, modifiedFromId: null },
        ],
      },
    ]);

    const [row] = await getCustomerBookingReport();

    expect(row).toMatchObject({ totalBookings: 2, confirmed: 1, cancelled: 1, totalSpent: 20 });
  });
});

describe("getCouponUsageReport — a changed booking uses the coupon once", () => {
  it("asks only for redemptions whose booking has not been replaced", async () => {
    couponDb.findMany.mockResolvedValue([]);

    await getCouponUsageReport();

    expect(couponDb.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          redemptions: { where: { booking: { modifiedTo: { is: null } } } },
        }),
      }),
    );
  });
});
