import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    taxonomy: { count: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { creditAdjustmentTypeListOrderBy, creditAdjustmentTypeListQuerySchema, listCreditAdjustmentTypesPage } =
  await import("./credit-adjustment-types");

const WHERE = { type: "credit_adjustment", deletedAt: null };

describe("creditAdjustmentTypeListQuerySchema", () => {
  it("defaults to the first 25, newest first", () => {
    expect(creditAdjustmentTypeListQuerySchema.parse({ limit: "25" })).toEqual({
      limit: 25,
      offset: 0,
      sort: "id",
      dir: "desc",
    });
  });

  it("drops a search — the list has no search box", () => {
    expect(creditAdjustmentTypeListQuerySchema.parse({ limit: "25", q: "goodwill" })).not.toHaveProperty("q");
  });

  it.each([
    { limit: "0" },
    { limit: "101" },
    { limit: "25", offset: "-1" },
    { limit: "25", sort: "type" },
    { limit: "25", dir: "sideways" },
  ])("refuses %o", (params) => {
    expect(creditAdjustmentTypeListQuerySchema.safeParse(params).success).toBe(false);
  });
});

describe("creditAdjustmentTypeListOrderBy", () => {
  it("sorts by name with newest id breaking ties", () => {
    expect(creditAdjustmentTypeListOrderBy("name", "asc")).toEqual([{ name: "asc" }, { id: "desc" }]);
  });

  it("keeps types with no updated date last both ways", () => {
    expect(creditAdjustmentTypeListOrderBy("updatedAt", "asc")[0]).toEqual({
      updatedAt: { sort: "asc", nulls: "last" },
    });
    expect(creditAdjustmentTypeListOrderBy("updatedAt", "desc")[0]).toEqual({
      updatedAt: { sort: "desc", nulls: "last" },
    });
  });
});

describe("listCreditAdjustmentTypesPage", () => {
  it("returns the page and the total, this taxonomy type only", async () => {
    db.taxonomy.count.mockResolvedValueOnce(3);
    db.taxonomy.findMany.mockResolvedValueOnce([
      { id: BigInt(2), name: "Loyalty bonus", createdBy: BigInt(7), updatedBy: null },
    ]);
    db.user.findMany.mockResolvedValue([{ id: BigInt(7), name: "Dara" }]);

    const page = await listCreditAdjustmentTypesPage(
      creditAdjustmentTypeListQuerySchema.parse({ limit: "2", offset: "2" }),
    );

    expect(page.total).toBe(3);
    expect(page.creditAdjustmentTypes[0]).toMatchObject({ name: "Loyalty bonus", createdByName: "Dara" });
    expect(db.taxonomy.count).toHaveBeenLastCalledWith({ where: WHERE });
    expect(db.taxonomy.findMany).toHaveBeenLastCalledWith({
      where: WHERE,
      orderBy: [{ id: "desc" }],
      skip: 2,
      take: 2,
    });
  });
});
