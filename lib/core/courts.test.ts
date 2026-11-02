import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    court: { count: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { courtChipWhere, courtListBaseWhere, courtListOrderBy, courtListQuerySchema, listCourtsPage } =
  await import("./courts");

/** A court row as `courtRowInclude` loads it. */
function court(id: number, opts: { sport?: string; firstHour?: string } = {}) {
  return {
    id: BigInt(id),
    code: `C${id}`,
    isActive: true,
    status: "active",
    createdBy: null,
    updatedBy: null,
    branch: { id: BigInt(1), name: "Main" },
    courtType: {
      id: BigInt(1),
      name: "Indoor",
      slots: opts.firstHour ? [{ hour: new Date(`1970-01-01T${opts.firstHour}:00.000Z`) }] : [],
    },
    sports: opts.sport ? [{ sport: { name: opts.sport } }] : [],
  };
}

describe("courtListQuerySchema", () => {
  it("defaults to the first 25, newest first, every chip", () => {
    expect(courtListQuerySchema.parse({ limit: "25" })).toEqual({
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
    { limit: "25", sort: "password" },
    { limit: "25", status: "deleted" },
    { limit: "25", status: "maintenance" },
  ])("refuses %o", (params) => {
    expect(courtListQuerySchema.safeParse(params).success).toBe(false);
  });
});

describe("courtListBaseWhere", () => {
  it("only hides deleted courts when there's no search", () => {
    expect(courtListBaseWhere("")).toEqual({ deletedAt: null });
  });

  it("searches code, branch and court type", () => {
    const contains = { contains: "c1", mode: "insensitive" };
    expect(courtListBaseWhere("c1").OR).toEqual([
      { code: contains },
      { branch: { name: contains } },
      { courtType: { name: contains } },
    ]);
  });
});

describe("courtChipWhere", () => {
  it("Inactive is every unlisted court, whatever its court status", () => {
    expect(courtChipWhere("inactive")).toEqual({ isActive: false });
  });

  it("Active is listed and not under maintenance", () => {
    expect(courtChipWhere("active")).toEqual({ isActive: true, status: "active" });
  });

  it("All adds nothing", () => {
    expect(courtChipWhere("all")).toEqual({});
  });
});

describe("courtListOrderBy", () => {
  it("puts listed courts first when Status sorts ascending", () => {
    expect(courtListOrderBy("status", "asc")).toEqual([
      { isActive: "desc" },
      { status: "asc" },
      { id: "desc" },
    ]);
  });

  it("keeps courts with no created date last both ways", () => {
    expect(courtListOrderBy("createdAt", "asc")[0]).toEqual({ createdAt: { sort: "asc", nulls: "last" } });
    expect(courtListOrderBy("createdAt", "desc")[0]).toEqual({ createdAt: { sort: "desc", nulls: "last" } });
  });
});

describe("listCourtsPage", () => {
  it("returns the page, the total and the chip counts", async () => {
    db.court.count
      .mockResolvedValueOnce(2) // total
      .mockResolvedValueOnce(17) // all
      .mockResolvedValueOnce(15) // active
      .mockResolvedValueOnce(2) // inactive
      .mockResolvedValueOnce(17); // overall
    db.court.findMany.mockResolvedValueOnce([court(8, { firstHour: "07:00" })]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listCourtsPage(courtListQuerySchema.parse({ limit: "10", offset: "10", status: "inactive" }));

    expect(page.total).toBe(2);
    expect(page.overall).toBe(17);
    expect(page.counts).toEqual({ all: 17, active: 15, inactive: 2 });
    expect(page.courts[0]).toMatchObject({ code: "C8", availableHours: { from: "07:00", to: "07:00" } });
    expect(db.court.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ skip: 10, take: 10, orderBy: [{ id: "desc" }] }),
    );
  });

  it("sorts by sport in memory, empty last, and loads only the page", async () => {
    db.court.count.mockResolvedValue(4);
    db.court.findMany
      // Every match's sort value, newest id first.
      .mockResolvedValueOnce([
        court(4, { sport: "Pickleball" }),
        court(3),
        court(2, { sport: "Badminton" }),
        court(1, { sport: "Pickleball" }),
      ])
      // Then the page itself, in whatever order the database likes.
      .mockResolvedValueOnce([court(1, { sport: "Pickleball" }), court(4, { sport: "Pickleball" })]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listCourtsPage(
      courtListQuerySchema.parse({ limit: "2", offset: "1", sort: "sport", dir: "asc" }),
    );

    // Badminton 2, Pickleball 4, Pickleball 1, (none) 3 — offset 1 takes 4 then 1.
    expect(db.court.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: { in: [BigInt(4), BigInt(1)] } } }),
    );
    expect(page.courts.map((c) => c.code)).toEqual(["C4", "C1"]);
  });
});
