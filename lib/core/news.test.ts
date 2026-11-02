import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    newsBanner: { count: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { listNewsBannersPage, newsListOrderBy, newsListQuerySchema } = await import("./news");

/** A banner row as `newsRowInclude` loads it. `branch` left out = every branch. */
function banner(id: number, branch?: string) {
  return {
    id: BigInt(id),
    title: `Banner ${id}`,
    isLive: true,
    createdBy: null,
    updatedBy: null,
    branch: branch ? { id: BigInt(1), name: branch } : null,
  };
}

describe("newsListQuerySchema", () => {
  it("defaults to the first 25, newest first", () => {
    expect(newsListQuerySchema.parse({ limit: "25" })).toEqual({
      limit: 25,
      offset: 0,
      sort: "id",
      dir: "desc",
    });
  });

  it("drops a search — the list has no search box", () => {
    expect(newsListQuerySchema.parse({ limit: "25", q: "holiday" })).not.toHaveProperty("q");
  });

  it.each([
    { limit: "0" },
    { limit: "101" },
    { limit: "25", offset: "-1" },
    { limit: "25", sort: "body" },
    { limit: "25", dir: "sideways" },
  ])("refuses %o", (params) => {
    expect(newsListQuerySchema.safeParse(params).success).toBe(false);
  });
});

describe("newsListOrderBy", () => {
  it("Status is is_live — Draft before Live ascending", () => {
    expect(newsListOrderBy("status", "asc")).toEqual([{ isLive: "asc" }, { id: "desc" }]);
  });

  it("keeps banners with no created date last both ways", () => {
    expect(newsListOrderBy("createdAt", "asc")[0]).toEqual({ createdAt: { sort: "asc", nulls: "last" } });
    expect(newsListOrderBy("createdAt", "desc")[0]).toEqual({ createdAt: { sort: "desc", nulls: "last" } });
  });
});

describe("listNewsBannersPage", () => {
  it("returns the page and the total", async () => {
    db.newsBanner.count.mockResolvedValueOnce(12);
    db.newsBanner.findMany.mockResolvedValueOnce([banner(3)]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listNewsBannersPage(newsListQuerySchema.parse({ limit: "10", offset: "10", sort: "title" }));

    expect(page.total).toBe(12);
    expect(page.newsBanners[0]).toMatchObject({ title: "Banner 3", branch: null, createdByName: null });
    expect(db.newsBanner.findMany).toHaveBeenLastCalledWith({
      where: { deletedAt: null },
      orderBy: [{ title: "desc" }, { id: "desc" }],
      skip: 10,
      take: 10,
      include: { branch: true },
    });
  });

  it.each(["asc", "desc"] as const)(
    "sorts by branch in memory with all-branch banners last (%s), and loads only the page",
    async (dir) => {
      db.newsBanner.count.mockResolvedValue(4);
      db.newsBanner.findMany
        // Every banner's branch, newest id first.
        .mockResolvedValueOnce([banner(4, "Riverside"), banner(3), banner(2, "Grand"), banner(1, "Riverside")])
        // Then the page itself, in whatever order the database likes.
        .mockResolvedValueOnce([banner(1, "Riverside"), banner(3), banner(4, "Riverside"), banner(2, "Grand")]);
      db.user.findMany.mockResolvedValue([]);

      const page = await listNewsBannersPage(newsListQuerySchema.parse({ limit: "3", offset: "1", sort: "branch", dir }));

      // asc: Grand 2, Riverside 4, Riverside 1, (all) 3 — offset 1 takes 4, 1, 3.
      // desc: Riverside 4, Riverside 1, Grand 2, (all) 3 — offset 1 takes 1, 2, 3.
      const ids = dir === "asc" ? [4, 1, 3] : [1, 2, 3];
      expect(db.newsBanner.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { id: { in: ids.map((id) => BigInt(id)) } } }),
      );
      expect(page.newsBanners.map((n) => n.title)).toEqual(ids.map((id) => `Banner ${id}`));
    },
  );
});
