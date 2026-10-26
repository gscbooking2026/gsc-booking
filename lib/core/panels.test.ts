import { beforeEach, describe, expect, it, vi } from "vitest";

// Prisma and the Live Courts snapshot are the I/O boundaries; both are mocked.
// $transaction hands the callback the same mock client, so a test can assert
// what ran inside it. Real atomicity (a failed save rolls back) is a database
// property — it was checked against the dev DB, see PLAN.md §3.
const { db, snapshotMock } = vi.hoisted(() => {
  const db = {
    panel: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      aggregate: vi.fn(),
    },
    panelCourt: { deleteMany: vi.fn(), createMany: vi.fn() },
    branch: { findFirst: vi.fn() },
    court: { findMany: vi.fn() },
    booking: { findMany: vi.fn() },
    user: { findMany: vi.fn() },
    $transaction: vi.fn(),
  };
  return { db, snapshotMock: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/core/live-courts", () => ({ getLiveCourtsSnapshot: snapshotMock }));

const {
  panelCreateSchema,
  panelUpdateSchema,
  createPanel,
  updatePanel,
  deletePanel,
  getPanel,
  getPanelScreen,
  PanelError,
} = await import("./panels");

function court(id: number, branchId = 1, extra: Record<string, unknown> = {}) {
  return { id: BigInt(id), code: `Court ${id}`, branchId: BigInt(branchId), isActive: true, deletedAt: null, ...extra };
}

function panelRow(courts: ReturnType<typeof court>[], extra: Record<string, unknown> = {}) {
  return {
    id: BigInt(7),
    uuid: "u",
    branchId: BigInt(1),
    name: "Panel A",
    layout: 3,
    seqNo: 0,
    isActive: true,
    createdBy: null,
    updatedBy: null,
    createdAt: null,
    updatedAt: null,
    deletedAt: null,
    branch: { id: BigInt(1), name: "Phnom Penh" },
    courts: courts.map((c, position) => ({ id: BigInt(100 + position), panelId: BigInt(7), courtId: c.id, position, createdAt: null, court: c })),
    ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
  db.user.findMany.mockResolvedValue([]);
});

describe("panelCreateSchema", () => {
  const valid = { name: "Panel A", branchId: "1", layout: 3 };

  it("accepts a valid panel and trims the name", () => {
    expect(panelCreateSchema.parse({ ...valid, name: "  Panel A  " }).name).toBe("Panel A");
  });

  it.each([
    ["blank name", { name: "   " }, "Name is required"],
    ["41-character name", { name: "x".repeat(41) }, "Name must be 40 characters or fewer"],
    ["missing branch", { branchId: "" }, "Branch is required"],
    ["non-numeric branch", { branchId: "abc" }, "Invalid branch"],
    ["0 columns", { layout: 0 }, "Columns must be 1–8"],
    ["9 columns", { layout: 9 }, "Columns must be 1–8"],
    ["fractional columns", { layout: 2.5 }, "Choose how many columns"],
    ["old layout name", { layout: "columns" }, "Choose how many columns"],
    ["missing layout", { layout: undefined }, "Choose how many columns"],
  ])("rejects %s", (_label, patch, message) => {
    const result = panelCreateSchema.safeParse({ ...valid, ...patch });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(message);
  });
});

describe("panelUpdateSchema", () => {
  it("accepts a partial update", () => {
    expect(panelUpdateSchema.safeParse({ layout: 4 }).success).toBe(true);
    expect(panelUpdateSchema.safeParse({ courtIds: [] }).success).toBe(true);
  });

  it("rejects a court listed twice", () => {
    const result = panelUpdateSchema.safeParse({ courtIds: ["1", "2", "1"] });
    expect(result.error?.issues[0]?.message).toBe("A court can only be on a panel once");
  });

  it("rejects a non-numeric court id", () => {
    expect(panelUpdateSchema.safeParse({ courtIds: ["1", "x"] }).success).toBe(false);
  });

  it("has no branchId — the branch can't change after create", () => {
    expect(panelUpdateSchema.parse({ branchId: "2" } as never)).not.toHaveProperty("branchId");
  });
});

describe("createPanel", () => {
  it("rejects a branch that doesn't exist or was deleted", async () => {
    db.branch.findFirst.mockResolvedValue(null);
    await expect(createPanel({ name: "X", branchId: "9", layout: 3 }, BigInt(1))).rejects.toMatchObject({
      status: 400,
      message: "Branch not found",
    });
    expect(db.panel.create).not.toHaveBeenCalled();
  });

  it("creates the panel with no courts, last in the list", async () => {
    db.branch.findFirst.mockResolvedValue({ id: BigInt(1) });
    db.panel.aggregate.mockResolvedValue({ _max: { seqNo: 2 } });
    db.panel.create.mockResolvedValue(panelRow([]));

    const panel = await createPanel({ name: "Panel C", branchId: "1", layout: 4 }, BigInt(5));

    expect(db.panel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { name: "Panel C", branchId: BigInt(1), layout: 4, seqNo: 3, isActive: true, createdBy: BigInt(5) },
      }),
    );
    expect(db.panelCourt.createMany).not.toHaveBeenCalled();
    expect(panel.courts).toEqual([]);
  });

  it("starts seqNo at 0 for the first panel", async () => {
    db.branch.findFirst.mockResolvedValue({ id: BigInt(1) });
    db.panel.aggregate.mockResolvedValue({ _max: { seqNo: null } });
    db.panel.create.mockResolvedValue(panelRow([]));
    await createPanel({ name: "Panel A", branchId: "1", layout: 3 }, BigInt(5));
    expect(db.panel.create.mock.calls[0][0].data.seqNo).toBe(0);
  });
});

describe("updatePanel", () => {
  beforeEach(() => {
    db.panel.findFirst.mockResolvedValue({ id: BigInt(7), branchId: BigInt(1) });
    db.panel.update.mockResolvedValue(panelRow([court(3), court(1)]));
  });

  it("404s on a missing or deleted panel", async () => {
    db.panel.findFirst.mockResolvedValue(null);
    await expect(updatePanel(BigInt(7), { name: "X" }, BigInt(1))).rejects.toMatchObject({ status: 404 });
  });

  it("replaces the court list in the given order, inside the transaction", async () => {
    db.court.findMany.mockResolvedValue([{ id: BigInt(3) }, { id: BigInt(1) }]);

    await updatePanel(BigInt(7), { courtIds: ["3", "1"] }, BigInt(5));

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.court.findMany).toHaveBeenCalledWith({
      where: { id: { in: [BigInt(3), BigInt(1)] }, branchId: BigInt(1), isActive: true, deletedAt: null },
      select: { id: true },
    });
    expect(db.panelCourt.deleteMany).toHaveBeenCalledWith({ where: { panelId: BigInt(7) } });
    expect(db.panelCourt.createMany).toHaveBeenCalledWith({
      data: [
        { panelId: BigInt(7), courtId: BigInt(3), position: 0 },
        { panelId: BigInt(7), courtId: BigInt(1), position: 1 },
      ],
    });
  });

  it("rejects a court from another branch (or inactive/deleted) before touching the saved list", async () => {
    db.court.findMany.mockResolvedValue([{ id: BigInt(3) }]); // court 16 isn't in branch 1

    await expect(updatePanel(BigInt(7), { courtIds: ["3", "16"] }, BigInt(5))).rejects.toMatchObject({
      status: 400,
      message: "Every court must be an active court of this panel's branch",
    });
    expect(db.panelCourt.deleteMany).not.toHaveBeenCalled();
    expect(db.panel.update).not.toHaveBeenCalled();
  });

  it("clears every court when given an empty list", async () => {
    db.court.findMany.mockResolvedValue([]);
    await updatePanel(BigInt(7), { courtIds: [] }, BigInt(5));
    expect(db.panelCourt.deleteMany).toHaveBeenCalled();
    expect(db.panelCourt.createMany).not.toHaveBeenCalled();
  });

  it("leaves the courts alone when courtIds isn't sent", async () => {
    await updatePanel(BigInt(7), { name: "Renamed", layout: 4 }, BigInt(5));
    expect(db.panelCourt.deleteMany).not.toHaveBeenCalled();
    expect(db.panel.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: BigInt(7) },
        data: { name: "Renamed", layout: 4, isActive: undefined, updatedBy: BigInt(5) },
      }),
    );
  });

  it("propagates a failed write so the transaction rolls back", async () => {
    db.court.findMany.mockResolvedValue([{ id: BigInt(3) }]);
    db.panelCourt.createMany.mockRejectedValue(new Error("db down"));
    await expect(updatePanel(BigInt(7), { courtIds: ["3"] }, BigInt(5))).rejects.toThrow("db down");
    expect(db.panel.update).not.toHaveBeenCalled();
  });
});

describe("deletePanel", () => {
  it("soft-deletes", async () => {
    db.panel.findFirst.mockResolvedValue({ id: BigInt(7) });
    await deletePanel(BigInt(7));
    expect(db.panel.update).toHaveBeenCalledWith({ where: { id: BigInt(7) }, data: { deletedAt: expect.any(Date) } });
  });

  it("404s on a missing panel", async () => {
    db.panel.findFirst.mockResolvedValue(null);
    await expect(deletePanel(BigInt(7))).rejects.toBeInstanceOf(PanelError);
  });
});

describe("getPanel — stale courts", () => {
  it("skips courts that were deleted, deactivated or moved branch, and re-counts positions", async () => {
    db.panel.findFirst.mockResolvedValue(
      panelRow([
        court(1),
        court(2, 1, { deletedAt: new Date() }),
        court(3, 1, { isActive: false }),
        court(4, 2), // moved to branch 2
        court(5),
      ]),
    );

    const panel = await getPanel(BigInt(7));

    expect(panel?.courts).toEqual([
      { id: BigInt(1), code: "Court 1", position: 0 },
      { id: BigInt(5), code: "Court 5", position: 1 },
    ]);
  });
});

describe("getPanelScreen", () => {
  const hour = (h: string, booking: { id: string } | null = null) => ({
    hour: h,
    durationMinutes: 30,
    fullCourtRate: "6",
    perPersonRate: null,
    booking: booking && { ...booking, no: `GSC-${booking.id}`, customerName: "Sok Dara", status: "paid" },
    block: null,
  });

  it("404s on a missing panel", async () => {
    db.panel.findFirst.mockResolvedValue(null);
    await expect(getPanelScreen(BigInt(7), new Date())).rejects.toMatchObject({ status: 404 });
  });

  it("returns the panel's courts in panel order, with booking totals and masked phones attached", async () => {
    db.panel.findFirst.mockResolvedValue(panelRow([court(3), court(1)]));
    db.panel.findMany.mockResolvedValue([{ id: BigInt(7), name: "Panel A", isActive: true }]);
    snapshotMock.mockResolvedValue({
      courts: [
        { id: "1", code: "Court 1", hours: [hour("09:00", { id: "50" }), hour("09:30", { id: "50" })] },
        { id: "2", code: "Court 2", hours: [hour("09:00")] }, // same branch, not on this panel
        { id: "3", code: "Court 3", hours: [hour("09:00")] },
      ],
    });
    db.booking.findMany.mockResolvedValue([
      { id: BigInt(50), total: { toString: () => "24.00" }, customer: { phone: "+855 12 345 678" } },
    ]);

    const date = new Date("2026-10-24T00:00:00.000Z");
    const screen = await getPanelScreen(BigInt(7), date);

    expect(snapshotMock).toHaveBeenCalledWith(date, { branchId: BigInt(1) });
    expect(screen.courts.map((c) => c.id)).toEqual(["3", "1"]);
    expect(screen.courts[1].hours[0].booking).toMatchObject({ no: "GSC-50", total: "24.00", phone: "012 *** 678" });
    expect(db.booking.findMany).toHaveBeenCalledWith({
      where: { id: { in: [BigInt(50)] } },
      select: { id: true, total: true, customer: { select: { phone: true } } },
    });
    expect(screen.panels).toEqual([{ id: BigInt(7), name: "Panel A", isActive: true }]);
  });

  it("skips the totals lookup when nothing is booked", async () => {
    db.panel.findFirst.mockResolvedValue(panelRow([court(1)]));
    db.panel.findMany.mockResolvedValue([]);
    snapshotMock.mockResolvedValue({ courts: [{ id: "1", code: "Court 1", hours: [hour("09:00")] }] });

    await getPanelScreen(BigInt(7), new Date());

    expect(db.booking.findMany).not.toHaveBeenCalled();
  });
});
