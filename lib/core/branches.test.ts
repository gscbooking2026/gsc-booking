import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    branch: { count: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/core/branch-image-storage", () => ({ removeBranchImages: vi.fn() }));

const { branchListBaseWhere, branchListOrderBy, branchListQuerySchema, listBranchesPage } = await import("./branches");

describe("branchListQuerySchema", () => {
  it("defaults to the first 25, newest first", () => {
    expect(branchListQuerySchema.parse({ limit: "25" })).toEqual({
      limit: 25,
      offset: 0,
      q: "",
      sort: "id",
      dir: "desc",
    });
  });

  it("drops a status, since the list has no chips", () => {
    expect(branchListQuerySchema.parse({ limit: "25", status: "deleted" })).not.toHaveProperty("status");
  });

  it.each([
    { limit: "0" },
    { limit: "101" },
    { limit: "25", offset: "-1" },
    { limit: "25", sort: "password" },
    { limit: "25", dir: "up" },
  ])("refuses %o", (params) => {
    expect(branchListQuerySchema.safeParse(params).success).toBe(false);
  });
});

describe("branchListBaseWhere", () => {
  it("only hides deleted branches when there's no search", () => {
    expect(branchListBaseWhere("")).toEqual({ deletedAt: null });
  });

  it("searches name and address", () => {
    const contains = { contains: "phnom", mode: "insensitive" };
    expect(branchListBaseWhere("phnom").OR).toEqual([{ name: contains }, { address: contains }]);
  });
});

describe("branchListOrderBy", () => {
  it("keeps branches with no address last both ways", () => {
    expect(branchListOrderBy("address", "asc")).toEqual([
      { address: { sort: "asc", nulls: "last" } },
      { id: "desc" },
    ]);
    expect(branchListOrderBy("address", "desc")[0]).toEqual({ address: { sort: "desc", nulls: "last" } });
  });

  it("sorts Courts on the court count", () => {
    expect(branchListOrderBy("courts", "desc")).toEqual([{ courts: { _count: "desc" } }, { id: "desc" }]);
  });

  it("sorts ID on its own", () => {
    expect(branchListOrderBy("id", "asc")).toEqual([{ id: "asc" }]);
  });
});

describe("listBranchesPage", () => {
  it("returns the page and the totals", async () => {
    db.branch.count
      .mockResolvedValueOnce(1) // total
      .mockResolvedValueOnce(3); // overall
    db.branch.findMany.mockResolvedValueOnce([
      { id: BigInt(2), name: "Riverside", createdBy: null, updatedBy: null, _count: { courts: 4 } },
    ]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listBranchesPage(
      branchListQuerySchema.parse({ limit: "10", offset: "10", q: "river", sort: "name", dir: "asc" }),
    );

    expect(page.total).toBe(1);
    expect(page.overall).toBe(3);
    expect(page.branches[0]).toMatchObject({ name: "Riverside", _count: { courts: 4 }, createdByName: null });
    expect(db.branch.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ skip: 10, take: 10, orderBy: [{ name: "asc" }, { id: "desc" }] }),
    );
  });
});
