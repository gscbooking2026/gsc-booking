import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const { requireApiPermissionMock, core } = vi.hoisted(() => ({
  requireApiPermissionMock: vi.fn(),
  core: {
    listPanels: vi.fn(),
    createPanel: vi.fn(),
    getPanel: vi.fn(),
    updatePanel: vi.fn(),
    deletePanel: vi.fn(),
    getPanelScreen: vi.fn(),
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/admin-auth", () => ({ requireApiPermission: requireApiPermissionMock }));
vi.mock("@/lib/core/panels", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/panels")>();
  return { ...actual, ...core };
});

const { PanelError } = await import("@/lib/core/panels");
const list = await import("./route");
const one = await import("./[id]/route");
const screen = await import("./[id]/screen/route");

function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(`http://localhost${url}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  requireApiPermissionMock.mockResolvedValue({ session: { userId: "5" } });
});

describe("permissions", () => {
  it("manages panels under settings.manage", async () => {
    core.listPanels.mockResolvedValue([]);
    await list.GET();
    expect(requireApiPermissionMock).toHaveBeenCalledWith("settings.manage");
  });

  it("reads the live screen under bookings.manage, like Live Courts", async () => {
    core.getPanelScreen.mockResolvedValue({});
    await screen.GET(req("/api/admin/panels/7/screen?date=2026-10-24"), ctx("7"));
    expect(requireApiPermissionMock).toHaveBeenCalledWith("bookings.manage");
  });

  it("returns the guard's response when the permission is missing", async () => {
    requireApiPermissionMock.mockResolvedValue({ error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) });
    const res = await list.POST(req("/api/admin/panels", "POST", { name: "X", branchId: "1", layout: "rows" }));
    expect(res.status).toBe(403);
    expect(core.createPanel).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/panels", () => {
  it("creates with the session user as creator", async () => {
    core.createPanel.mockResolvedValue({ id: "9" });
    const res = await list.POST(req("/api/admin/panels", "POST", { name: " Panel C ", branchId: "1", layout: "columns" }));
    expect(res.status).toBe(201);
    expect(core.createPanel).toHaveBeenCalledWith({ name: "Panel C", branchId: "1", layout: "columns" }, BigInt(5));
  });

  it("400s on invalid input with the first message", async () => {
    const res = await list.POST(req("/api/admin/panels", "POST", { name: "X", branchId: "1", layout: "grid" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Choose columns or rows" });
  });

  it("400s on a non-JSON body", async () => {
    const res = await list.POST(new NextRequest("http://localhost/api/admin/panels", { method: "POST", body: "nope" }));
    expect(res.status).toBe(400);
  });

  it("maps a PanelError to its status", async () => {
    core.createPanel.mockRejectedValue(new PanelError("Branch not found", 400));
    const res = await list.POST(req("/api/admin/panels", "POST", { name: "X", branchId: "9", layout: "rows" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Branch not found" });
  });
});

describe("/api/admin/panels/[id]", () => {
  it("400s on a non-numeric id", async () => {
    const res = await one.GET(req("/api/admin/panels/abc"), ctx("abc"));
    expect(res.status).toBe(400);
  });

  it("404s on a missing panel", async () => {
    core.getPanel.mockResolvedValue(null);
    const res = await one.GET(req("/api/admin/panels/7"), ctx("7"));
    expect(res.status).toBe(404);
  });

  it("PATCH passes the ordered court list through", async () => {
    core.updatePanel.mockResolvedValue({ id: "7" });
    const res = await one.PATCH(req("/api/admin/panels/7", "PATCH", { courtIds: ["3", "1"] }), ctx("7"));
    expect(res.status).toBe(200);
    expect(core.updatePanel).toHaveBeenCalledWith(BigInt(7), { courtIds: ["3", "1"] }, BigInt(5));
  });

  it("PATCH 400s on a duplicate court without calling the service", async () => {
    const res = await one.PATCH(req("/api/admin/panels/7", "PATCH", { courtIds: ["1", "1"] }), ctx("7"));
    expect(res.status).toBe(400);
    expect(core.updatePanel).not.toHaveBeenCalled();
  });

  it("PATCH maps a cross-branch court error", async () => {
    core.updatePanel.mockRejectedValue(new PanelError("Every court must be an active court of this panel's branch", 400));
    const res = await one.PATCH(req("/api/admin/panels/7", "PATCH", { courtIds: ["16"] }), ctx("7"));
    expect(res.status).toBe(400);
  });

  it("DELETE 404s on a missing panel", async () => {
    core.deletePanel.mockRejectedValue(new PanelError("Panel not found", 404));
    const res = await one.DELETE(req("/api/admin/panels/7", "DELETE"), ctx("7"));
    expect(res.status).toBe(404);
  });
});

describe("GET /api/admin/panels/[id]/screen", () => {
  it("400s on a bad date", async () => {
    const res = await screen.GET(req("/api/admin/panels/7/screen?date=24-10-2026"), ctx("7"));
    expect(res.status).toBe(400);
    expect(core.getPanelScreen).not.toHaveBeenCalled();
  });

  it("reads the given date at UTC midnight", async () => {
    core.getPanelScreen.mockResolvedValue({ courts: [] });
    await screen.GET(req("/api/admin/panels/7/screen?date=2026-10-24"), ctx("7"));
    expect(core.getPanelScreen).toHaveBeenCalledWith(BigInt(7), new Date("2026-10-24T00:00:00.000Z"));
  });

  it("404s on a missing panel", async () => {
    core.getPanelScreen.mockRejectedValue(new PanelError("Panel not found", 404));
    const res = await screen.GET(req("/api/admin/panels/7/screen?date=2026-10-24"), ctx("7"));
    expect(res.status).toBe(404);
  });
});
