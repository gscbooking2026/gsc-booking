import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  bookingFindUnique: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    booking: { findUnique: db.bookingFindUnique },
    user: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

const { getBooking } = await import("./bookings");

beforeEach(() => {
  vi.clearAllMocks();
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
