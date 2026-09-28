import { describe, expect, it } from "vitest";
import {
  checkoutFromReturnUrl,
  confirmChangeLabel,
  initialModifySelection,
  isSameSession,
  modifyButtonLabel,
  modifyDays,
  modifySummaryLine,
} from "./modify-booking";

/* Mini App booking modification (2026-09-26). */
describe("modifyButtonLabel", () => {
  it("counts the changes used out of 2", () => {
    expect(modifyButtonLabel(0)).toBe("Modify (0/2)");
    expect(modifyButtonLabel(2)).toBe("Modify (2/2)");
  });
});

describe("modifySummaryLine", () => {
  it("splits a pricier change into credit and KHQR", () => {
    expect(modifySummaryLine({ difference: 12, creditApplied: 5, bankDue: 7 })).toBe(
      "Pay $12.00 (credit $5.00 + KHQR $7.00)",
    );
  });

  it("names only the part that pays", () => {
    expect(modifySummaryLine({ difference: 5, creditApplied: 5, bankDue: 0 })).toBe("Pay $5.00 (credit)");
    expect(modifySummaryLine({ difference: 7, creditApplied: 0, bankDue: 7 })).toBe("Pay $7.00 (KHQR)");
  });

  it("refunds a cheaper change to credit", () => {
    expect(modifySummaryLine({ difference: -8, creditApplied: 0, bankDue: 0 })).toBe("Refund $8.00 to credit");
  });

  it("says when the price doesn't change", () => {
    expect(modifySummaryLine({ difference: 0, creditApplied: 0, bankDue: 0 })).toBe("No price change");
  });
});

describe("confirmChangeLabel", () => {
  it("asks to pay when KHQR is due", () => {
    expect(confirmChangeLabel({ difference: 12, creditApplied: 5, bankDue: 7 })).toBe("Pay $7.00 & change");
  });

  it("just confirms otherwise", () => {
    expect(confirmChangeLabel({ difference: -8, creditApplied: 0, bankDue: 0 })).toBe("Confirm change");
    expect(confirmChangeLabel(null)).toBe("Confirm change");
  });
});

describe("initialModifySelection", () => {
  it("prefills the current session", () => {
    expect(
      initialModifySelection({ date: "2026-09-27", hours: ["18:30", "18:00", "19:00"], courtId: "5" }),
    ).toEqual({ date: "2026-09-27", startTime: "18:00", duration: 90, courtId: "5" });
  });
});

describe("isSameSession", () => {
  const booking = { date: "2026-09-27", hours: ["18:00", "18:30"], courtId: "5" };

  it("is true for the booking's own session", () => {
    expect(isSameSession(booking, { date: "2026-09-27", startTime: "18:00", duration: 60, courtId: "5" })).toBe(true);
  });

  it("is false when anything moved", () => {
    expect(isSameSession(booking, { date: "2026-09-27", startTime: "18:00", duration: 90, courtId: "5" })).toBe(false);
    expect(isSameSession(booking, { date: "2026-09-27", startTime: "18:00", duration: 60, courtId: "6" })).toBe(false);
    expect(isSameSession(booking, { date: "2026-09-28", startTime: "18:00", duration: 60, courtId: "5" })).toBe(false);
  });
});

describe("modifyDays", () => {
  it("is the week from today", () => {
    expect(modifyDays("2026-09-26", "2026-09-27")).toEqual([
      "2026-09-26",
      "2026-09-27",
      "2026-09-28",
      "2026-09-29",
      "2026-09-30",
      "2026-10-01",
      "2026-10-02",
    ]);
  });

  it("stretches to include a booking further out", () => {
    const days = modifyDays("2026-09-26", "2026-10-05");
    expect(days[0]).toBe("2026-09-26");
    expect(days.at(-1)).toBe("2026-10-05");
  });
});

/* Review fix: back from ABA — even after cancelling there — the screen checks
 * the payment once, so a cancelled checkout is settled as failed and the
 * booking is free to change again instead of waiting out the payment. */
describe("checkoutFromReturnUrl", () => {
  it("resumes the returned payment", () => {
    expect(checkoutFromReturnUrl(new URLSearchParams("tranId=GSC-X"))).toEqual({ tranId: "GSC-X", amount: 0 });
  });

  it("still checks a cancelled one", () => {
    expect(checkoutFromReturnUrl(new URLSearchParams("tranId=GSC-X&cancelled=1"))).toEqual({
      tranId: "GSC-X",
      amount: 0,
    });
  });

  it("is nothing without a tranId", () => {
    expect(checkoutFromReturnUrl(new URLSearchParams(""))).toBeNull();
  });
});
