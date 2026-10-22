import { describe, expect, it } from "vitest";
import { modificationSummary, originalSummary } from "./change-history-dialog";

describe("modificationSummary", () => {
  // Shaped like booking 323's first change in the real DB.
  const row = {
    id: "22",
    courtLabel: "Badminton Court 1",
    slotDate: "2026-09-29T00:00:00.000Z",
    hours: { slots: [{ hour: "18:00" }, { hour: "18:30" }, { hour: "19:00" }, { hour: "19:30" }] },
    oldTotal: "18",
    newTotal: "36",
    difference: "18",
    creditApplied: "0",
    bankDue: "18",
    status: "paid",
    createdAt: "2026-09-29T02:50:00.000Z",
    appliedAt: "2026-09-29T02:50:01.000Z",
  };

  it("fills each column, in venue time", () => {
    expect(modificationSummary(row)).toEqual({
      id: "22",
      changedAt: "Sep 29, 9:50 AM",
      court: "Badminton Court 1",
      date: "Tue, Sep 29",
      time: "6:00 PM – 8:00 PM",
      oldTotal: "$18.00",
      newTotal: "$36.00",
      difference: "+$18.00",
      paymentMethod: "KHQR",
    });
  });

  it("names what paid the extra, and a dash when nothing was paid", () => {
    expect(
      modificationSummary({ ...row, creditApplied: "18", bankDue: "0" }).paymentMethod,
    ).toBe("Credit");
    expect(
      modificationSummary({ ...row, difference: "-9", status: "refunded", bankDue: "0" })
        .paymentMethod,
    ).toBe("—");
    expect(
      modificationSummary({ ...row, difference: "0", status: "modified", bankDue: "0" })
        .paymentMethod,
    ).toBe("—");
  });

  it("shows a refund as negative and no change as a dash", () => {
    expect(modificationSummary({ ...row, difference: "-9" }).difference).toBe("-$9.00");
    expect(modificationSummary({ ...row, difference: "0" }).difference).toBe("—");
  });

  it("falls back to createdAt for a change that never applied", () => {
    expect(modificationSummary({ ...row, status: "pending", appliedAt: null }).changedAt).toBe(
      "Sep 29, 9:50 AM",
    );
  });

  it("keeps a slot date from shifting a day", () => {
    expect(modificationSummary({ ...row, slotDate: "2026-10-01T00:00:00.000Z" }).date).toBe(
      "Thu, Oct 1",
    );
  });
});

describe("originalSummary", () => {
  // Shaped like GSC-0667's first booking (id 793) in the real DB.
  const original = {
    id: "793",
    createdAt: "2026-10-21T12:05:00.000Z",
    courtLabel: "Badminton Court 2",
    total: "7",
    status: "cancelled",
    paymentMethod: { code: "credits", name: "Credits" },
    slotDate: "2026-10-22T00:00:00.000Z",
    hours: ["18:00", "18:30"],
  };

  it("fills the Original row from the first booking", () => {
    expect(originalSummary(original)).toEqual({
      id: "Original",
      changedAt: "Oct 21, 7:05 PM",
      court: "Badminton Court 2",
      date: "Thu, Oct 22",
      time: "6:00 PM – 7:00 PM",
      oldTotal: "—",
      newTotal: "$7.00",
      difference: "—",
      paymentMethod: "Credit",
    });
  });

  it("dashes the date and time it lost before they were kept", () => {
    const row = originalSummary({ ...original, slotDate: null, hours: null });
    expect([row.date, row.time]).toEqual(["—", "—"]);
  });

  it("names the method, and a dash when none was recorded", () => {
    expect(
      originalSummary({ ...original, paymentMethod: { code: "khqr", name: "KHQR" } }).paymentMethod,
    ).toBe("KHQR");
    expect(originalSummary({ ...original, paymentMethod: null }).paymentMethod).toBe("—");
  });
});
