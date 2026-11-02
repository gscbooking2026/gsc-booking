import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    creditPackage: { count: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { creditPackageListOrderBy, creditPackageListQuerySchema, listCreditPackagesPage } = await import(
  "./credit-packages"
);

/** A package row as the list loads it. */
function creditPackage(id: number) {
  return { id: BigInt(id), name: `Pack ${id}`, credits: "15", price: "14", badge: null, createdBy: null, updatedBy: null };
}

describe("creditPackageListQuerySchema", () => {
  it("defaults to the first 25, newest first", () => {
    expect(creditPackageListQuerySchema.parse({ limit: "25" })).toEqual({
      limit: 25,
      offset: 0,
      sort: "id",
      dir: "desc",
    });
  });

  it("drops a search — the list has no search box", () => {
    expect(creditPackageListQuerySchema.parse({ limit: "25", q: "starter" })).not.toHaveProperty("q");
  });

  it.each([
    { limit: "0" },
    { limit: "101" },
    { limit: "25", offset: "-1" },
    { limit: "25", sort: "password" },
    { limit: "25", dir: "sideways" },
  ])("refuses %o", (params) => {
    expect(creditPackageListQuerySchema.safeParse(params).success).toBe(false);
  });
});

describe("creditPackageListOrderBy", () => {
  it("sorts by price with newest id breaking ties", () => {
    expect(creditPackageListOrderBy("price", "desc")).toEqual([{ price: "desc" }, { id: "desc" }]);
  });

  it("keeps packages with no badge last both ways", () => {
    expect(creditPackageListOrderBy("badge", "asc")[0]).toEqual({ badge: { sort: "asc", nulls: "last" } });
    expect(creditPackageListOrderBy("badge", "desc")[0]).toEqual({ badge: { sort: "desc", nulls: "last" } });
  });

  it("ID needs no tie-break", () => {
    expect(creditPackageListOrderBy("id", "asc")).toEqual([{ id: "asc" }]);
  });
});

describe("listCreditPackagesPage", () => {
  it("returns the page and the total, live packages only", async () => {
    db.creditPackage.count.mockResolvedValueOnce(30);
    db.creditPackage.findMany.mockResolvedValueOnce([creditPackage(5)]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listCreditPackagesPage(
      creditPackageListQuerySchema.parse({ limit: "10", offset: "10", sort: "credits", dir: "asc" }),
    );

    expect(page.total).toBe(30);
    expect(page.creditPackages[0]).toMatchObject({ name: "Pack 5", createdByName: null });
    expect(db.creditPackage.count).toHaveBeenLastCalledWith({ where: { deletedAt: null } });
    expect(db.creditPackage.findMany).toHaveBeenLastCalledWith({
      where: { deletedAt: null },
      orderBy: [{ credits: "asc" }, { id: "desc" }],
      skip: 10,
      take: 10,
    });
  });
});
