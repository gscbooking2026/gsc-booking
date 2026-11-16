import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    user: { count: vi.fn(), findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const { userListOrderBy, userListQuerySchema, listUsersPage } = await import("./users");

describe("userListQuerySchema", () => {
  it("defaults to the first 25, newest first", () => {
    expect(userListQuerySchema.parse({ limit: "25" })).toEqual({ limit: 25, offset: 0, sort: "id", dir: "desc" });
  });

  it("ignores search and chips — the list has neither", () => {
    expect(userListQuerySchema.parse({ limit: "25", q: "x", status: "deleted" })).not.toHaveProperty("q");
  });

  it.each([
    { limit: "0" },
    { limit: "101" },
    { limit: "25", offset: "-1" },
    { limit: "25", sort: "supabaseUid" },
    { limit: "25", dir: "up" },
  ])("refuses %o", (params) => {
    expect(userListQuerySchema.safeParse(params).success).toBe(false);
  });
});

describe("userListOrderBy", () => {
  it("sorts the role by its name", () => {
    expect(userListOrderBy("role", "asc")).toEqual([{ role: { name: "asc" } }, { id: "desc" }]);
  });

  it("puts suspended users first when Status sorts ascending", () => {
    expect(userListOrderBy("status", "asc")).toEqual([{ isActive: "asc" }, { id: "desc" }]);
  });

  it("keeps users with no updated date last both ways", () => {
    expect(userListOrderBy("updatedAt", "desc")[0]).toEqual({ updatedAt: { sort: "desc", nulls: "last" } });
  });
});

describe("listUsersPage", () => {
  it("returns the live users' page and total, without auth fields", async () => {
    db.user.count.mockResolvedValueOnce(30);
    db.user.findMany
      .mockResolvedValueOnce([{ id: BigInt(7), name: "Dara", createdBy: BigInt(1) }])
      // withActorNames' lookup.
      .mockResolvedValueOnce([{ id: BigInt(1), name: "Owner" }]);

    const page = await listUsersPage(userListQuerySchema.parse({ limit: "25", offset: "25", sort: "email", dir: "asc" }));

    expect(page.total).toBe(30);
    expect(page.users[0]).toMatchObject({ name: "Dara", createdByName: "Owner" });
    const call = db.user.findMany.mock.calls[0][0];
    expect(call).toMatchObject({
      where: { deletedAt: null },
      skip: 25,
      take: 25,
      orderBy: [{ email: "asc" }, { id: "desc" }],
    });
    expect(call.select).not.toHaveProperty("supabaseUid");
    expect(db.user.count).toHaveBeenCalledWith({ where: { deletedAt: null } });
  });
});
