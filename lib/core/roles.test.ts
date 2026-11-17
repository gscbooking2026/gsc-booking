import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    role: { count: vi.fn(), findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { roleListOrderBy, roleListQuerySchema, listRolesPage } = await import("./roles");

describe("roleListQuerySchema", () => {
  it("defaults to the first 25, newest first", () => {
    expect(roleListQuerySchema.parse({ limit: "25" })).toEqual({ limit: 25, offset: 0, sort: "id", dir: "desc" });
  });

  it.each([{ limit: "0" }, { limit: "101" }, { limit: "25", offset: "-1" }, { limit: "25", sort: "code" }])(
    "refuses %o",
    (params) => {
      expect(roleListQuerySchema.safeParse(params).success).toBe(false);
    },
  );
});

describe("roleListOrderBy", () => {
  it("keeps roles with no description last both ways", () => {
    expect(roleListOrderBy("description", "asc")).toEqual([
      { description: { sort: "asc", nulls: "last" } },
      { id: "desc" },
    ]);
    expect(roleListOrderBy("description", "desc")[0]).toEqual({ description: { sort: "desc", nulls: "last" } });
  });

  it("counts permissions in the database", () => {
    expect(roleListOrderBy("permissions", "desc")).toEqual([{ permissions: { _count: "desc" } }, { id: "desc" }]);
  });

  it("orders by id alone", () => {
    expect(roleListOrderBy("id", "asc")).toEqual([{ id: "asc" }]);
  });
});

describe("listRolesPage", () => {
  it("returns the page and the total", async () => {
    db.role.count.mockResolvedValueOnce(5);
    db.role.findMany.mockResolvedValueOnce([{ id: BigInt(2), name: "Staff", permissions: [] }]);

    const page = await listRolesPage(roleListQuerySchema.parse({ limit: "2", offset: "2", sort: "name", dir: "asc" }));

    expect(page).toEqual({ roles: [{ id: BigInt(2), name: "Staff", permissions: [] }], total: 5 });
    expect(db.role.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ skip: 2, take: 2, orderBy: [{ name: "asc" }, { id: "desc" }] }),
    );
  });
});
