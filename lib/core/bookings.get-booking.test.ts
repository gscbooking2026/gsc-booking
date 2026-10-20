import { beforeEach, describe, expect, it, vi } from "vitest";

// A chain 101 → 202 → 303: 202 replaced 101, 303 replaced 202.
const CHAIN: Record<string, { modifiedFromId: bigint | null; next: bigint | null }> = {
  "101": { modifiedFromId: null, next: BigInt(202) },
  "202": { modifiedFromId: BigInt(101), next: BigInt(303) },
  "303": { modifiedFromId: BigInt(202), next: null },
};

const db = vi.hoisted(() => ({
  bookingFindUnique: vi.fn(),
  modificationFindMany: vi.fn(),
  creditLogFindMany: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    booking: { findUnique: db.bookingFindUnique },
    bookingModification: { findMany: db.modificationFindMany },
    creditHistoryLog: { findMany: db.creditLogFindMany },
    court: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

const { getBooking } = await import("./bookings");

beforeEach(() => {
  vi.clearAllMocks();
  db.bookingFindUnique.mockImplementation(
    async ({ where }: { where: { id?: bigint; modifiedFromId?: bigint } }) => {
      // The chain walk: back by id, forward by modifiedFromId.
      if (where.modifiedFromId != null) {
        const next = CHAIN[String(where.modifiedFromId)]?.next;
        return next ? { id: next } : null;
      }
      const row = CHAIN[String(where.id)];
      return row
        ? { id: where.id, modifiedFromId: row.modifiedFromId, createdBy: null, updatedBy: null, modifiedTo: null }
        : null;
    },
  );
  db.modificationFindMany.mockResolvedValue([]);
  db.creditLogFindMany.mockResolvedValue([]);
});

/* A change leaves the old booking's "paid with credit" entry on the old id
 * (2026-10-20), so the replacement reads the ledger back through its chain. */
describe("getBooking — credit ledger", () => {
  it("reads a replacement's credit back through the bookings it replaced", async () => {
    const logs = [{ id: BigInt(1), amount: "-13.00" }];
    db.creditLogFindMany.mockResolvedValue(logs);

    const booking = await getBooking(BigInt(303));

    expect(db.creditLogFindMany).toHaveBeenCalledWith({
      where: { bookingId: { in: [BigInt(101), BigInt(202), BigInt(303)] } },
      orderBy: { createdAt: "desc" },
    });
    expect(booking?.creditHistoryLogs).toBe(logs);
  });

  it("leaves out the bookings that came after a replaced one", async () => {
    await getBooking(BigInt(202));

    expect(db.creditLogFindMany).toHaveBeenCalledWith({
      where: { bookingId: { in: [BigInt(101), BigInt(202)] } },
      orderBy: { createdAt: "desc" },
    });
  });

  it("reads only its own ledger when it was never changed", async () => {
    await getBooking(BigInt(101));

    expect(db.creditLogFindMany).toHaveBeenCalledWith({
      where: { bookingId: { in: [BigInt(101)] } },
      orderBy: { createdAt: "desc" },
    });
  });
});
