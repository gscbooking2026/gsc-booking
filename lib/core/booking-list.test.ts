import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    booking: {
      count: vi.fn(),
      groupBy: vi.fn(),
      findMany: vi.fn(),
    },
    branch: { findMany: vi.fn() },
    sport: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const {
  bookingChipWhere,
  bookingListBaseWhere,
  bookingListOrderBy,
  bookingListQuerySchema,
  listBookingsPage,
} = await import("./booking-list");
const { venueTodayISO } = await import("@/lib/time");
const { ACTIVE_BOOKING_WHERE } = await import("./booking-versions");

describe("bookingListQuerySchema", () => {
  it("defaults to the first 25, newest first", () => {
    expect(bookingListQuerySchema.parse({ limit: "25" })).toEqual({
      limit: 25,
      offset: 0,
      status: "all",
      q: "",
      sort: "id",
      dir: "desc",
    });
  });

  it.each([
    { limit: "0" },
    { limit: "101" },
    { limit: "25", offset: "-1" },
    { limit: "25", createdFrom: "13/10/2026" },
    { limit: "25", sort: "password" },
    { limit: "25", sportId: "badminton" },
    { limit: "25", branchId: "1; drop" },
  ])("refuses %o", (params) => {
    expect(bookingListQuerySchema.safeParse(params).success).toBe(false);
  });
});

/** Active versions only, and never a failed booking (2026-12-16). */
const LISTED = { AND: [ACTIVE_BOOKING_WHERE, { status: { not: "failed" } }] };

describe("bookingListBaseWhere — what staff see", () => {
  it("always leaves out replaced versions and failed bookings", () => {
    expect(bookingListBaseWhere({ q: "x", branchId: "3" }).AND).toEqual([LISTED]);
  });
});

describe("listBookingsPage — what staff see", () => {
  it("applies the filter to the total, the chip counts and the overall count", async () => {
    db.booking.count.mockResolvedValue(0);
    db.booking.groupBy.mockResolvedValue([]);
    db.booking.findMany.mockResolvedValue([]);
    db.branch.findMany.mockResolvedValue([]);
    db.sport.findMany.mockResolvedValue([]);
    await listBookingsPage(bookingListQuerySchema.parse({ limit: "25" }));
    expect(JSON.stringify(db.booking.groupBy.mock.calls[0][0].where, (_, v) =>
      typeof v === "bigint" ? v.toString() : v)).toContain("modifications");
    for (const c of db.booking.count.mock.calls) {
      expect(JSON.stringify(c[0].where)).toContain("modifications");
      expect(JSON.stringify(c[0].where)).toContain('{"status":{"not":"failed"}}');
    }
  });
});

describe("venueTodayISO", () => {
  it("is already tomorrow in Phnom Penh after 17:00 UTC", () => {
    expect(venueTodayISO(new Date("2026-10-13T16:59:00Z"))).toBe("2026-10-13");
    expect(venueTodayISO(new Date("2026-10-13T17:00:00Z"))).toBe("2026-10-14");
  });
});

describe("bookingListBaseWhere — created range", () => {
  it("covers whole venue-local days, both ends inclusive", () => {
    const where = bookingListBaseWhere({
      q: "",
      createdFrom: "2026-10-01",
      createdTo: "2026-10-13",
    });
    expect(where.createdAt).toEqual({
      // Midnight in Phnom Penh is 17:00 UTC the day before.
      gte: new Date("2026-09-30T17:00:00.000Z"),
      lt: new Date("2026-10-13T17:00:00.000Z"),
    });
  });

  it("takes either end alone", () => {
    expect(bookingListBaseWhere({ q: "", createdTo: "2026-12-31" }).createdAt).toEqual({
      lt: new Date("2026-12-31T17:00:00.000Z"),
    });
  });

  it("leaves createdAt and search off when unset", () => {
    expect(bookingListBaseWhere({ q: "" })).toEqual({ AND: [LISTED] });
  });

  it("filters by branch", () => {
    expect(bookingListBaseWhere({ q: "", branchId: "3" }).branchId).toBe(BigInt(3));
  });

  it("filters by the court's sport", () => {
    expect(bookingListBaseWhere({ q: "", sportId: "2" }).court).toEqual({
      sports: { some: { sportId: BigInt(2), isActive: true } },
    });
  });

  it("searches booking no., customer, court and branch", () => {
    expect(bookingListBaseWhere({ q: "sok" }).OR).toHaveLength(4);
  });
});

describe("bookingChipWhere", () => {
  it("All adds nothing; a status matches it; Today matches the slot date", () => {
    expect(bookingChipWhere("all", "2026-10-13")).toEqual({});
    expect(bookingChipWhere("paid", "2026-10-13")).toEqual({ status: "paid" });
    expect(bookingChipWhere("today", "2026-10-13")).toEqual({
      bookingSlots: { some: { slotDate: new Date("2026-10-13T00:00:00.000Z") } },
    });
  });
});

describe("bookingListOrderBy", () => {
  it("breaks ties on newest id so pages don't overlap", () => {
    expect(bookingListOrderBy("total", "asc")).toEqual([
      { total: "asc" },
      { id: "desc" },
    ]);
    expect(bookingListOrderBy("id", "asc")).toEqual([{ id: "asc" }]);
  });
});

describe("listBookingsPage", () => {
  it("reads the page with its customer, court and slots", async () => {
    db.booking.count.mockResolvedValue(0);
    db.booking.groupBy.mockResolvedValue([]);
    db.booking.findMany.mockResolvedValue([]);
    db.branch.findMany.mockResolvedValue([]);
    db.sport.findMany.mockResolvedValue([]);

    await listBookingsPage(bookingListQuerySchema.parse({ limit: "25" }));

    expect(db.booking.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          customer: true,
          court: { include: { branch: true } },
          bookingSlots: { orderBy: { hour: "asc" } },
        },
      }),
    );
  });
});
