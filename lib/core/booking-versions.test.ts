import { beforeEach, describe, expect, it, vi } from "vitest";

const { bookingDb } = vi.hoisted(() => ({
  bookingDb: { findUnique: vi.fn(), findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: { booking: bookingDb } }));

const {
  isActiveVersion,
  resolveActiveBookingId,
  bookingChainIdsTx,
  ACTIVE_BOOKING_WHERE,
  parsePreviousSession,
  sessionSlots,
} = await import("./booking-versions");

describe("isActiveVersion", () => {
  const none: { status: string }[] = [];
  it("hides replaced, failed-change and in-flight-change rows", () => {
    // Replaced: stored `cancelled` (2026-11-17), told by the paid change.
    expect(
      isActiveVersion({ status: "cancelled", referenceBookingId: null, modifications: [{ status: "paid" }] }),
    ).toBe(false);
    // A change that was later cancelled still replaced this row.
    expect(
      isActiveVersion({ status: "cancelled", referenceBookingId: null, modifications: [{ status: "cancelled" }] }),
    ).toBe(false);
    expect(isActiveVersion({ status: "failed", referenceBookingId: BigInt(1), modifications: none })).toBe(false);
    expect(isActiveVersion({ status: "pending", referenceBookingId: BigInt(1), modifications: none })).toBe(false);
  });
  it("keeps paid changes and ordinary rows", () => {
    expect(isActiveVersion({ status: "paid", referenceBookingId: BigInt(1), modifications: none })).toBe(true);
    expect(isActiveVersion({ status: "cancelled", referenceBookingId: null, modifications: none })).toBe(true);
    expect(isActiveVersion({ status: "pending", referenceBookingId: null, modifications: none })).toBe(true);
  });
  it("keeps the old row while its change is still being paid, or after it failed", () => {
    expect(
      isActiveVersion({ status: "paid", referenceBookingId: null, modifications: [{ status: "pending" }] }),
    ).toBe(true);
    expect(
      isActiveVersion({ status: "paid", referenceBookingId: null, modifications: [{ status: "failed" }] }),
    ).toBe(true);
  });
});

describe("ACTIVE_BOOKING_WHERE", () => {
  it("is the documented shape", () => {
    expect(ACTIVE_BOOKING_WHERE).toEqual({
      modifications: { none: { status: { notIn: ["pending", "failed"] } } },
      NOT: { referenceBookingId: { not: null }, status: { in: ["pending", "failed"] } },
    });
  });
});

describe("resolveActiveBookingId", () => {
  beforeEach(() => vi.clearAllMocks());
  const A = { id: BigInt(1), no: "GSC-1", customerId: BigInt(7) };

  it("returns the active row of the chain for an old id", async () => {
    bookingDb.findUnique.mockResolvedValue(A);
    bookingDb.findMany.mockResolvedValue([
      { id: BigInt(2), status: "paid", referenceBookingId: BigInt(1), modifications: [] },
      {
        id: BigInt(1),
        status: "cancelled",
        referenceBookingId: null,
        modifications: [{ status: "paid" }],
      },
    ]);
    expect(await resolveActiveBookingId(BigInt(1), BigInt(7))).toBe(BigInt(2));
  });

  it("is null for another customer's booking", async () => {
    bookingDb.findUnique.mockResolvedValue(A);
    expect(await resolveActiveBookingId(BigInt(1), BigInt(8))).toBeNull();
    expect(bookingDb.findMany).not.toHaveBeenCalled();
  });

  it("is null when the booking doesn't exist", async () => {
    bookingDb.findUnique.mockResolvedValue(null);
    expect(await resolveActiveBookingId(BigInt(9), BigInt(7))).toBeNull();
  });

  it("falls back to the original id when no row is active", async () => {
    bookingDb.findUnique.mockResolvedValue(A);
    bookingDb.findMany.mockResolvedValue([{ id: BigInt(1), status: "cancelled", referenceBookingId: null, modifications: [{ status: "paid" }] }]);
    expect(await resolveActiveBookingId(BigInt(1), BigInt(7))).toBe(BigInt(1));
  });
});

describe("bookingChainIdsTx", () => {
  it("returns same-no same-customer non-failed ids, oldest first", async () => {
    const tx = { booking: { findUnique: vi.fn(), findMany: vi.fn() } };
    tx.booking.findUnique.mockResolvedValue({ no: "GSC-1", customerId: BigInt(7) });
    tx.booking.findMany.mockResolvedValue([{ id: BigInt(1) }, { id: BigInt(2) }]);
    const ids = await bookingChainIdsTx(tx as never, BigInt(2));
    expect(ids).toEqual([BigInt(1), BigInt(2)]);
    expect(tx.booking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { no: "GSC-1", customerId: BigInt(7), status: { not: "failed" } },
        orderBy: [{ modifiedCount: "asc" }, { id: "asc" }],
      }),
    );
  });
  it("never matches on a missing number: a booking being paid for is its own chain", async () => {
    const tx = { booking: { findUnique: vi.fn(), findMany: vi.fn() } };
    tx.booking.findUnique.mockResolvedValue({ no: null, customerId: BigInt(7), status: "pending" });
    expect(await bookingChainIdsTx(tx as never, BigInt(2))).toEqual([BigInt(2)]);
    tx.booking.findUnique.mockResolvedValue({ no: null, customerId: BigInt(7), status: "failed" });
    expect(await bookingChainIdsTx(tx as never, BigInt(2))).toEqual([]);
    expect(tx.booking.findMany).not.toHaveBeenCalled();
  });
  it("is [] for a missing booking", async () => {
    const tx = { booking: { findUnique: vi.fn().mockResolvedValue(null), findMany: vi.fn() } };
    expect(await bookingChainIdsTx(tx as never, BigInt(2))).toEqual([]);
  });
});

describe("parsePreviousSession / sessionSlots", () => {
  const prev = { courtId: "2", courtCode: "A2", date: "2026-11-15", hours: ["17:00", "17:30"] };

  it("reads a well-formed previous_session and rejects anything else", () => {
    expect(parsePreviousSession(prev)).toEqual(prev);
    expect(parsePreviousSession(null)).toBeNull();
    expect(parsePreviousSession([])).toBeNull();
    expect(parsePreviousSession({ ...prev, date: "15/11/2026" })).toBeNull();
    expect(parsePreviousSession({ ...prev, hours: [17] })).toBeNull();
  });

  it("uses the row's own slots when it has any", () => {
    const slots = [{ slotDate: new Date("2026-11-20T00:00:00Z"), hour: new Date("1970-01-01T09:00:00Z") }];
    expect(sessionSlots({ bookingSlots: slots, previousSession: prev })).toBe(slots);
  });

  it("falls back to previous_session for a replaced row with no slots", () => {
    expect(sessionSlots({ bookingSlots: [], previousSession: prev })).toEqual([
      { slotDate: new Date("2026-11-15T00:00:00Z"), hour: new Date("1970-01-01T17:00:00Z") },
      { slotDate: new Date("2026-11-15T00:00:00Z"), hour: new Date("1970-01-01T17:30:00Z") },
    ]);
    expect(sessionSlots({ bookingSlots: [], previousSession: null })).toEqual([]);
  });
});
