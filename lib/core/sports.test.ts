import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    sport: { count: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { listSportsPage, sportListBaseWhere, sportListOrderBy, sportListQuerySchema } = await import("./sports");

describe("sportListQuerySchema", () => {
  it("defaults to the first 25, newest first", () => {
    expect(sportListQuerySchema.parse({ limit: "25" })).toEqual({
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
    { limit: "25", dir: "up" },
  ])("refuses %o", (params) => {
    expect(sportListQuerySchema.safeParse(params).success).toBe(false);
  });
});

describe("sportListBaseWhere", () => {
  it("only hides deleted sports when there's no search", () => {
    expect(sportListBaseWhere("")).toEqual({ deletedAt: null });
  });

  it("searches name and code", () => {
    const contains = { contains: "pick", mode: "insensitive" };
    expect(sportListBaseWhere("pick").OR).toEqual([{ name: contains }, { code: contains }]);
  });
});

describe("sportListOrderBy", () => {
  it("sorts Courts on the court count", () => {
    expect(sportListOrderBy("courts", "asc")).toEqual([{ courts: { _count: "asc" } }, { id: "desc" }]);
  });

  it("keeps sports with no created date last both ways", () => {
    expect(sportListOrderBy("createdAt", "asc")[0]).toEqual({ createdAt: { sort: "asc", nulls: "last" } });
    expect(sportListOrderBy("createdAt", "desc")[0]).toEqual({ createdAt: { sort: "desc", nulls: "last" } });
  });
});

describe("listSportsPage", () => {
  it("returns the page and the totals", async () => {
    db.sport.count
      .mockResolvedValueOnce(4) // total
      .mockResolvedValueOnce(4); // overall
    db.sport.findMany.mockResolvedValueOnce([
      { id: BigInt(3), name: "Pickleball", code: "pickleball", createdBy: null, updatedBy: null, _count: { courts: 6 } },
    ]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listSportsPage(sportListQuerySchema.parse({ limit: "2", offset: "2" }));

    expect(page.total).toBe(4);
    expect(page.overall).toBe(4);
    expect(page.sports[0]).toMatchObject({ code: "pickleball", _count: { courts: 6 } });
    expect(db.sport.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ skip: 2, take: 2, orderBy: [{ id: "desc" }] }),
    );
  });
});
