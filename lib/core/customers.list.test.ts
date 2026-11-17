import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    customer: { count: vi.fn(), groupBy: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { customerListBaseWhere, customerListOrderBy, customerListQuerySchema, listCustomersPage } =
  await import("./customers");

describe("customerListQuerySchema", () => {
  it("defaults to the first 25, newest first, every status", () => {
    expect(customerListQuerySchema.parse({ limit: "25" })).toEqual({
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
  ])("refuses %o", (params) => {
    expect(customerListQuerySchema.safeParse(params).success).toBe(false);
  });
});

describe("customerListBaseWhere", () => {
  it("matches everyone with no search", () => {
    expect(customerListBaseWhere("")).toEqual({});
  });

  it("searches name, phone, email and Telegram", () => {
    const contains = { contains: "012", mode: "insensitive" };
    expect(customerListBaseWhere("012")).toEqual({
      OR: [{ name: contains }, { phone: contains }, { email: contains }, { telegramId: contains }],
    });
  });
});

describe("customerListOrderBy", () => {
  it("sorts Total Bookings on the booking count", () => {
    expect(customerListOrderBy("bookings", "desc")).toEqual([{ bookings: { _count: "desc" } }, { id: "desc" }]);
  });

  it("keeps customers without a phone last both ways", () => {
    expect(customerListOrderBy("phone", "asc")[0]).toEqual({ phone: { sort: "asc", nulls: "last" } });
    expect(customerListOrderBy("phone", "desc")[0]).toEqual({ phone: { sort: "desc", nulls: "last" } });
  });
});

describe("listCustomersPage", () => {
  it("returns the page, the total and per-status counts over the search", async () => {
    db.customer.count.mockResolvedValueOnce(3).mockResolvedValueOnce(120);
    db.customer.groupBy.mockResolvedValueOnce([
      { status: "active", _count: { _all: 9 } },
      { status: "blocked", _count: { _all: 3 } },
    ]);
    db.customer.findMany.mockResolvedValueOnce([
      { id: BigInt(7), name: "Dara", createdBy: null, updatedBy: null, _count: { bookings: 2 } },
    ]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listCustomersPage(
      customerListQuerySchema.parse({ limit: "10", offset: "20", status: "blocked", q: "da" }),
    );

    expect(page.total).toBe(3);
    expect(page.overall).toBe(120);
    expect(page.counts).toEqual({ all: 12, active: 9, inactive: 0, blocked: 3 });
    expect(page.customers[0]).toMatchObject({ name: "Dara", createdByName: null });
    // The chip narrows the page but never the counts.
    expect(db.customer.groupBy).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: customerListBaseWhere("da") }),
    );
    expect(db.customer.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { AND: [customerListBaseWhere("da"), { status: "blocked" }] },
        skip: 20,
        take: 10,
      }),
    );
  });
});
