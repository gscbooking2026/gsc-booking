import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { requireApiPermissionMock, cancelMock, confirmMock, updateMock } = vi.hoisted(() => ({
  requireApiPermissionMock: vi.fn(),
  cancelMock: vi.fn(),
  confirmMock: vi.fn(),
  updateMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/admin-auth", () => ({ requireApiPermission: requireApiPermissionMock }));
vi.mock("@/lib/core/bookings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/bookings")>();
  return {
    ...actual,
    cancelBooking: cancelMock,
    confirmPendingBooking: confirmMock,
    updateBooking: updateMock,
  };
});

const { PATCH } = await import("./route");

function patch(payload: unknown) {
  return PATCH(
    new NextRequest("http://localhost/api/admin/bookings/101", {
      method: "PATCH",
      body: JSON.stringify(payload),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: "101" }) } as never,
  );
}

/* PATCH /api/admin/bookings/[id] carries three bodies: cancel, Mark as Paid
 * (2026-09-25), or a full edit. Each command is told apart by its `status`
 * literal, which an edit body never has. */
describe("PATCH /api/admin/bookings/[id] — which command", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireApiPermissionMock.mockResolvedValue({ session: { userId: "3" } });
    cancelMock.mockResolvedValue({ booking: { id: "101" } });
    confirmMock.mockResolvedValue({ id: "101" });
    updateMock.mockResolvedValue({ id: "101" });
  });

  it("marks a pay-later booking as paid", async () => {
    const res = await patch({ status: "paid", paymentMethod: "khqr", paymentReference: "TX-1" });

    expect(res.status).toBe(200);
    expect(confirmMock).toHaveBeenCalledWith(
      BigInt(101),
      { status: "paid", paymentMethod: "khqr", paymentReference: "TX-1" },
      BigInt(3),
    );
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("does not take credit as a Mark as Paid method", async () => {
    const res = await patch({ status: "paid", paymentMethod: "credits" });

    expect(res.status).toBe(400);
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it("still cancels", async () => {
    await patch({ status: "cancelled" });

    // Staff may cancel a "Pay later" booking too (2026-09-25).
    expect(cancelMock).toHaveBeenCalledWith(BigInt(101), BigInt(3), { allowStaffPending: true });
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it("cancels and refunds as credit when staff pick Cancel and refund", async () => {
    cancelMock.mockResolvedValue({ booking: { id: "101" }, refunded: 20, creditBalance: 32 });

    const res = await patch({ status: "cancelled", refund: true });

    expect(cancelMock).toHaveBeenCalledWith(BigInt(101), BigInt(3), {
      allowStaffPending: true,
      refundCreditToCustomer: true,
    });
    expect((await res.json()).refund).toEqual({ amount: 20, creditBalance: 32 });
  });

  it("does not refund when refund is false", async () => {
    await patch({ status: "cancelled", refund: false });

    expect(cancelMock).toHaveBeenCalledWith(BigInt(101), BigInt(3), { allowStaffPending: true });
  });

  it("still edits", async () => {
    await patch({
      courtId: "1",
      date: "2026-09-20",
      hours: ["18:00"],
      pricingMode: "full_court",
      peopleCount: 1,
      customerId: "7",
      paymentMethod: "cash",
    });

    expect(updateMock).toHaveBeenCalled();
    expect(confirmMock).not.toHaveBeenCalled();
  });
});
