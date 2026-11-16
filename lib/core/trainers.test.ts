import { describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    trainer: { count: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const { trainerChipWhere, trainerListBaseWhere, trainerListOrderBy, trainerListQuerySchema, listTrainersPage } =
  await import("./trainers");

/** A trainer row as `TRAINER_INCLUDE` loads it. */
function trainer(id: number, branch?: string) {
  return {
    id: BigInt(id),
    name: `Coach ${id}`,
    status: "available",
    createdBy: null,
    updatedBy: null,
    branch: branch ? { id: BigInt(1), name: branch } : null,
    sports: [],
  };
}

describe("trainerListQuerySchema", () => {
  it("defaults to the first 25, newest first, every chip", () => {
    expect(trainerListQuerySchema.parse({ limit: "25" })).toEqual({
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
    { limit: "25", sort: "hourlyRate" },
    { limit: "25", status: "deleted" },
    { limit: "25", status: "active" },
  ])("refuses %o", (params) => {
    expect(trainerListQuerySchema.safeParse(params).success).toBe(false);
  });
});

describe("trainerListBaseWhere", () => {
  it("only hides deleted trainers when there's no search", () => {
    expect(trainerListBaseWhere("")).toEqual({ deletedAt: null });
  });

  it("searches name, contact and branch", () => {
    const contains = { contains: "sok", mode: "insensitive" };
    expect(trainerListBaseWhere("sok").OR).toEqual([
      { name: contains },
      { contact: contains },
      { branch: { name: contains } },
    ]);
  });
});

describe("trainerChipWhere", () => {
  it("matches the trainer's status", () => {
    expect(trainerChipWhere("on_leave")).toEqual({ status: "on_leave" });
    expect(trainerChipWhere("all")).toEqual({});
  });
});

describe("trainerListOrderBy", () => {
  it("keeps trainers with no contact last both ways", () => {
    expect(trainerListOrderBy("contact", "asc")).toEqual([
      { contact: { sort: "asc", nulls: "last" } },
      { id: "desc" },
    ]);
    expect(trainerListOrderBy("contact", "desc")[0]).toEqual({ contact: { sort: "desc", nulls: "last" } });
  });

  it("counts sports in the database", () => {
    expect(trainerListOrderBy("sports", "desc")).toEqual([{ sports: { _count: "desc" } }, { id: "desc" }]);
  });
});

describe("listTrainersPage", () => {
  it("returns the page, the total and the chip counts", async () => {
    db.trainer.count
      .mockResolvedValueOnce(2) // total
      .mockResolvedValueOnce(9) // all
      .mockResolvedValueOnce(7) // available
      .mockResolvedValueOnce(2) // on_leave
      .mockResolvedValueOnce(12); // overall
    db.trainer.findMany.mockResolvedValueOnce([trainer(5, "Main")]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listTrainersPage(
      trainerListQuerySchema.parse({ limit: "10", offset: "10", status: "on_leave", q: "coach" }),
    );

    expect(page.total).toBe(2);
    expect(page.overall).toBe(12);
    expect(page.counts).toEqual({ all: 9, available: 7, on_leave: 2 });
    expect(page.trainers[0]).toMatchObject({ name: "Coach 5", createdByName: null });
    expect(db.trainer.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ skip: 10, take: 10, orderBy: [{ id: "desc" }] }),
    );
  });

  it("sorts by branch in memory, no branch last, and loads only the page", async () => {
    db.trainer.count.mockResolvedValue(4);
    db.trainer.findMany
      // Every match's branch, newest id first.
      .mockResolvedValueOnce([trainer(4, "Toul Kork"), trainer(3), trainer(2, "BKK"), trainer(1, "Toul Kork")])
      // Then the page itself, in whatever order the database likes.
      .mockResolvedValueOnce([trainer(3), trainer(2, "BKK")]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listTrainersPage(
      trainerListQuerySchema.parse({ limit: "2", offset: "2", sort: "branch", dir: "desc" }),
    );

    // Toul Kork 4, Toul Kork 1, BKK 2, (none) 3 — offset 2 takes 2 then 3.
    expect(db.trainer.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: { in: [BigInt(2), BigInt(3)] } } }),
    );
    expect(page.trainers.map((t) => t.name)).toEqual(["Coach 2", "Coach 3"]);
  });
});
