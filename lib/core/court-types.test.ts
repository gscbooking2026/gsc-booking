import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    courtType: { count: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { courtTypeListBaseWhere, courtTypeListOrderBy, courtTypeListQuerySchema, listCourtTypesPage } =
  await import("./court-types");

/** A court type row as `courtTypeRowInclude` loads it: one open slot per hour,
 *  each at `weekday` full-court rate (or none). */
function courtType(id: number, opts: { hours?: string[]; weekday?: number } = {}) {
  return {
    id: BigInt(id),
    name: `Type ${id}`,
    createdBy: null,
    updatedBy: null,
    _count: { courts: 1 },
    slots: (opts.hours ?? []).map((h) => ({
      hour: new Date(`1970-01-01T${h}:00.000Z`),
      weekdayFullCourtRate: opts.weekday ?? null,
      weekdayPerPersonRate: null,
      weekendFullCourtRate: null,
      weekendPerPersonRate: null,
      holidayFullCourtRate: null,
      holidayPerPersonRate: null,
    })),
  };
}

describe("courtTypeListQuerySchema", () => {
  it("defaults to the first 25, newest first", () => {
    expect(courtTypeListQuerySchema.parse({ limit: "25" })).toEqual({
      limit: 25,
      offset: 0,
      q: "",
      sort: "id",
      dir: "desc",
    });
  });

  it.each([
    { limit: "0" },
    { limit: "101" },
    { limit: "25", offset: "-1" },
    { limit: "25", sort: "password" },
    // Its column is hidden, so it isn't a sort either.
    { limit: "25", sort: "holidayRates" },
  ])("refuses %o", (params) => {
    expect(courtTypeListQuerySchema.safeParse(params).success).toBe(false);
  });
});

describe("courtTypeListBaseWhere", () => {
  it("only hides deleted types when there's no search", () => {
    expect(courtTypeListBaseWhere("")).toEqual({ deletedAt: null });
  });

  it("searches the name", () => {
    expect(courtTypeListBaseWhere("large")).toEqual({
      deletedAt: null,
      name: { contains: "large", mode: "insensitive" },
    });
  });
});

describe("courtTypeListOrderBy", () => {
  it("sorts Courts on the court count", () => {
    expect(courtTypeListOrderBy("courts", "desc")).toEqual([{ courts: { _count: "desc" } }, { id: "desc" }]);
  });

  it("sorts Name with the newest-id tie-break", () => {
    expect(courtTypeListOrderBy("name", "asc")).toEqual([{ name: "asc" }, { id: "desc" }]);
  });
});

describe("listCourtTypesPage", () => {
  it("returns the summarized page and the totals", async () => {
    db.courtType.count
      .mockResolvedValueOnce(3) // total
      .mockResolvedValueOnce(3); // overall
    db.courtType.findMany.mockResolvedValueOnce([courtType(2, { hours: ["18:00", "07:00"], weekday: 25 })]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listCourtTypesPage(courtTypeListQuerySchema.parse({ limit: "1", offset: "1" }));

    expect(page.total).toBe(3);
    expect(page.overall).toBe(3);
    expect(page.courtTypes[0]).toMatchObject({
      name: "Type 2",
      openHours: 2,
      availableHours: { from: "07:00", to: "18:00" },
      weekdayRates: { fullCourt: { min: "25.00", max: "25.00" }, perPerson: null, inherited: false },
    });
    expect(page.courtTypes[0]).not.toHaveProperty("slots");
    expect(db.courtType.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ skip: 1, take: 1, orderBy: [{ id: "desc" }] }),
    );
  });

  it("sorts by weekday rate floor in memory, unpriced last, and loads only the page", async () => {
    db.courtType.count.mockResolvedValue(4);
    db.courtType.findMany
      // Every match's slots, newest id first.
      .mockResolvedValueOnce([
        courtType(4, { hours: ["08:00"], weekday: 30 }),
        courtType(3),
        courtType(2, { hours: ["08:00"], weekday: 20 }),
        courtType(1, { hours: ["08:00"], weekday: 30 }),
      ])
      // Then the page itself, in whatever order the database likes.
      .mockResolvedValueOnce([courtType(1, { hours: ["08:00"], weekday: 30 }), courtType(4, { hours: ["08:00"], weekday: 30 })]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listCourtTypesPage(
      courtTypeListQuerySchema.parse({ limit: "2", offset: "1", sort: "weekdayRates", dir: "asc" }),
    );

    // $20 (2), $30 (4), $30 (1), unpriced (3) — offset 1 takes 4 then 1.
    expect(db.courtType.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: { in: [BigInt(4), BigInt(1)] } } }),
    );
    expect(page.courtTypes.map((ct) => ct.name)).toEqual(["Type 4", "Type 1"]);
  });

  it("sorts Open Hours as a count, zero included", async () => {
    db.courtType.count.mockResolvedValue(3);
    db.courtType.findMany
      .mockResolvedValueOnce([courtType(3, { hours: ["08:00"] }), courtType(2), courtType(1, { hours: ["08:00", "09:00"] })])
      .mockImplementationOnce(async ({ where }: { where: { id: { in: bigint[] } } }) =>
        where.id.in.map((id) => courtType(Number(id))),
      );
    db.user.findMany.mockResolvedValue([]);

    await listCourtTypesPage(courtTypeListQuerySchema.parse({ limit: "25", sort: "openHours", dir: "desc" }));

    // 0 open hours is a count, not a blank — it sorts as a number, last only
    // because it's the smallest.
    expect(db.courtType.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: { in: [BigInt(1), BigInt(3), BigInt(2)] } } }),
    );
  });
});
