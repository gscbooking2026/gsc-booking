import { describe, expect, it } from "vitest";
import {
  canCancelBooking,
  drawerMode,
  createPaymentFields,
  drawerCredit,
  formFromBooking,
  issuedLine,
  isReadOnlyExempt,
  maxCreditFor,
  newBookingPayment,
  settleUnpaidPayload,
  rateSummaryLines,
} from "./walkin-drawer";

/* Live Courts now opens a booked cell straight into this drawer, so the drawer
 * carries the Cancel action the booking detail dialog used to own. The gate has
 * to stay exactly what that dialog enforced: cancelling is for a booking that
 * currently HOLDS its court hours, and only `paid` does.
 *
 * Getting this wrong is not cosmetic in either direction. Too loose and staff
 * "cancel" a booking that already gave its slots back — cancelBooking hands the
 * coupon use back a second time and, where the caller opts into a refund, can
 * pay it out again. Too tight and a no-show's court stays blocked with no way to
 * free it from the board. */
describe("canCancelBooking", () => {
  it("allows cancelling a paid booking", () => {
    expect(canCancelBooking("paid")).toBe(true);
  });

  it("refuses a booking that already gave its slots back", () => {
    expect(canCancelBooking("cancelled")).toBe(false);
    expect(canCancelBooking("expired")).toBe(false);
    expect(canCancelBooking("failed")).toBe(false);
  });

  it("refuses a pending booking, which is still holding for payment", () => {
    // `pending` is an ABA hold: expireStaleBookingHolds owns releasing it, and
    // a staff cancel racing that sweep is a fight over the same slot rows.
    expect(canCancelBooking("pending")).toBe(false);
  });

  it("refuses a status it doesn't recognise rather than guessing", () => {
    // A status added later must not become cancellable by default — that is
    // how a new hold state silently gains a second, unaudited release path.
    expect(canCancelBooking("some_future_status")).toBe(false);
    expect(canCancelBooking("")).toBe(false);
  });
});

/* Edit Booking opens read-only (2026-09-25): staff must press Edit before any
 * field changes, so an existing booking can't be altered by a stray click.
 * New Booking has nothing to protect and stays editable from the start. */
describe("drawerMode", () => {
  it("is create for a new booking, whatever the edit flag says", () => {
    expect(drawerMode(null, false)).toBe("create");
    expect(drawerMode(undefined, true)).toBe("create");
  });

  it("opens an existing booking read-only", () => {
    expect(drawerMode("42", false)).toBe("view");
  });

  it("unlocks an existing booking once Edit is pressed", () => {
    expect(drawerMode("42", true)).toBe("edit");
  });
});

/* The form an existing booking seeds — and what Discard restores. One
 * function for both, so "discard my edits" can never drift from "what was
 * loaded". */
describe("formFromBooking", () => {
  function booking(overrides: Record<string, unknown> = {}) {
    return {
      id: "42",
      no: "GSC-0228",
      status: "paid",
      pricingMode: "per_person",
      rateTier: "weekday",
      peopleCount: 4,
      internalNote: null,
      paymentMethod: { code: "cash" },
      paymentReference: null,
      discountTotal: "0",
      total: "20",
      coupon: null,
      customer: { id: "7", name: "John" },
      payments: [],
      creditHistoryLogs: [],
      paymentAllocations: [],
      court: { id: "c5", branch: { id: "b1" } },
      bookingSlots: [
        { slotDate: "2026-09-26T00:00:00.000Z", hour: "1970-01-01T14:00:00.000Z" },
        { slotDate: "2026-09-26T00:00:00.000Z", hour: "1970-01-01T13:00:00.000Z" },
      ],
      ...overrides,
    } as unknown as Parameters<typeof formFromBooking>[0];
  }

  it("carries the booking's court, date, sorted hours and pricing", () => {
    const form = formFromBooking(booking());

    expect(form).toMatchObject({
      branchId: "b1",
      courtId: "c5",
      date: "2026-09-26",
      rateTier: "weekday",
      hours: ["13:00", "14:00"],
      pricingMode: "per_person",
      peopleCount: "4",
      paymentMethod: "cash",
      applyCredit: false,
      paymentReference: "",
      internalNote: "",
    });
  });

  it("keeps a credit-paid booking's method rather than reading it as not recorded", () => {
    expect(formFromBooking(booking({ paymentMethod: { code: "credits" } })).paymentMethod).toBe(
      "credits",
    );
  });

  it("reads a method the counter doesn't settle with as not recorded", () => {
    expect(formFromBooking(booking({ paymentMethod: { code: "card" } })).paymentMethod).toBe("");
    expect(formFromBooking(booking({ paymentMethod: null })).paymentMethod).toBe("");
  });

  it("keeps the saved reference and internal note", () => {
    const form = formFromBooking(
      booking({ paymentReference: "TX-9", internalNote: "paid at desk" }),
    );
    expect(form.paymentReference).toBe("TX-9");
    expect(form.internalNote).toBe("paid at desk");
  });
});

/* Staff choose how much credit a new walk-in spends (2026-09-25): a switch,
 * an amount pre-filled with the max, and a Max button. These are the rules
 * the drawer applies before the server re-judges them. */
describe("maxCreditFor", () => {
  it("is the smaller of the balance and the booking total", () => {
    expect(maxCreditFor(40, 18)).toBe(18);
    expect(maxCreditFor(15, 24)).toBe(15);
  });

  it("is 0 for no balance or no total", () => {
    expect(maxCreditFor(0, 24)).toBe(0);
    expect(maxCreditFor(40, 0)).toBe(0);
    expect(maxCreditFor(-5, 24)).toBe(0);
  });
});

describe("drawerCredit", () => {
  it("follows the max while the amount is at max", () => {
    expect(drawerCredit({ atMax: true, input: "5" }, 18)).toEqual({ amount: 18, error: null });
  });

  it("spends a typed amount within the max", () => {
    expect(drawerCredit({ atMax: false, input: "10" }, 18)).toEqual({ amount: 10, error: null });
    expect(drawerCredit({ atMax: false, input: "7.25" }, 18)).toEqual({ amount: 7.25, error: null });
  });

  it("accepts a typed amount equal to the max", () => {
    expect(drawerCredit({ atMax: false, input: "18" }, 18)).toEqual({ amount: 18, error: null });
  });

  it("refuses an empty or non-numeric amount", () => {
    expect(drawerCredit({ atMax: false, input: "" }, 18).error).toBe("Enter an amount.");
    expect(drawerCredit({ atMax: false, input: "abc" }, 18).error).toBe("Enter an amount.");
  });

  it("refuses zero or less", () => {
    expect(drawerCredit({ atMax: false, input: "0" }, 18).error).toBe("Must be more than $0.");
  });

  it("refuses fractions of a cent", () => {
    expect(drawerCredit({ atMax: false, input: "1.005" }, 18).error).toBe("Use whole cents.");
  });

  it("refuses more than the max, including after the total drops below a typed amount", () => {
    expect(drawerCredit({ atMax: false, input: "20" }, 18).error).toBe("More than the max ($18.00).");
  });

  it("spends nothing while the amount is invalid", () => {
    expect(drawerCredit({ atMax: false, input: "20" }, 18).amount).toBe(0);
  });
});

/* The read-only Edit Booking view blocks every interaction inside the form —
 * except display-only parts marked `data-readonly-exempt`, like the Payment
 * records fold-out, which staff should be able to open without pressing Edit
 * (2026-09-25). */
describe("isReadOnlyExempt", () => {
  it("lets through an interaction inside an exempt element", () => {
    const target = { closest: (sel: string) => (sel === "[data-readonly-exempt]" ? {} : null) };
    expect(isReadOnlyExempt(target)).toBe(true);
  });

  it("blocks an interaction anywhere else", () => {
    expect(isReadOnlyExempt({ closest: () => null })).toBe(false);
  });

  it("blocks when the target isn't an element (text node, null)", () => {
    expect(isReadOnlyExempt(null)).toBe(false);
    expect(isReadOnlyExempt({})).toBe(false);
  });
});

/* Phone bookings (2026-09-25): "Pay later" saves a booking pending; Mark as
 * Paid confirms it. The drawer rules below are what staff can do with one. */
describe("canCancelBooking — pay-later bookings", () => {
  it("allows cancelling an unpaid (staff pay-later) booking", () => {
    expect(canCancelBooking("unpaid")).toBe(true);
  });

  it("still refuses a Mini App booking waiting for ABA", () => {
    expect(canCancelBooking("pending")).toBe(false);
  });
});

describe("formFromBooking — pay-later bookings", () => {
  it("loads a staff pay-later booking with no method selected", () => {
    const booking = {
      id: "42", no: "GSC-0250", status: "pending", createdBy: "3", holdExpiresAt: null,
      pricingMode: "full_court", rateTier: "weekday", peopleCount: 1,
      internalNote: null, paymentMethod: null, paymentReference: null,
      discountTotal: "0", total: "24", coupon: null, customer: { id: "7", name: "A" },
      payments: [], creditHistoryLogs: [], paymentAllocations: [],
      court: { id: "c5", branch: { id: "b1" } },
      bookingSlots: [{ slotDate: "2026-09-26T00:00:00.000Z", hour: "1970-01-01T18:00:00.000Z" }],
    } as unknown as Parameters<typeof formFromBooking>[0];

    // No method yet: the Payment Method group shows nothing selected.
    expect(formFromBooking(booking).paymentMethod).toBe("");
  });
});

/* New Booking (2026-09-25, revised): Payment Method is optional and starts
 * unselected — no method picked means "pay later", so the booking is saved
 * pending and settled later with Mark as Paid. The drawer sends the server's
 * explicit `pay_later` for that. */
describe("createPaymentFields", () => {
  it("sends the picked counter method", () => {
    expect(createPaymentFields({ paymentMethod: "cash", payingWithCredit: false, needsRemainder: false })).toEqual({
      paymentMethod: "cash",
      remainderPaymentMethod: null,
    });
  });

  it("sends pay_later when no method is picked", () => {
    expect(createPaymentFields({ paymentMethod: "", payingWithCredit: false, needsRemainder: false })).toEqual({
      paymentMethod: "pay_later",
      remainderPaymentMethod: null,
    });
  });

  it("with credit and a remainder, sends the picked method for the rest", () => {
    expect(createPaymentFields({ paymentMethod: "khqr", payingWithCredit: true, needsRemainder: true })).toEqual({
      paymentMethod: "credits",
      remainderPaymentMethod: "khqr",
    });
  });

  it("with credit and a remainder but no method, leaves the rest for later", () => {
    expect(createPaymentFields({ paymentMethod: "", payingWithCredit: true, needsRemainder: true })).toEqual({
      paymentMethod: "credits",
      remainderPaymentMethod: "pay_later",
    });
  });

  it("with credit covering it all, sends no remainder", () => {
    expect(createPaymentFields({ paymentMethod: "", payingWithCredit: true, needsRemainder: false })).toEqual({
      paymentMethod: "credits",
      remainderPaymentMethod: null,
    });
  });
});

/* Edit Booking shows when the booking was created and by whom (2026-09-25):
 * "Created 9/25/2026, 3:52:49 PM by Admin" for staff, no "by" for the Mini
 * App — in the venue's timezone (Asia/Phnom_Penh, UTC+7) whatever the
 * browser's. */
describe("issuedLine", () => {
  it("names the staff member who created it, in venue time", () => {
    // 08:52:49 UTC is 3:52:49 PM in Phnom Penh.
    expect(
      issuedLine({ createdAt: "2026-09-25T08:52:49.163Z", createdBy: "1", createdByName: "Admin" }),
    ).toBe("Created 9/25/2026, 3:52:49 PM by Admin");
  });

  it("has no 'by' for a Mini App booking", () => {
    expect(
      issuedLine({ createdAt: "2026-09-25T04:32:31.000Z", createdBy: null, createdByName: null }),
    ).toBe("Created 9/25/2026, 11:32:31 AM");
  });

  it("falls back to 'by staff' when the staff member's name is unknown", () => {
    expect(
      issuedLine({ createdAt: "2026-09-25T08:52:49.000Z", createdBy: "9", createdByName: null }),
    ).toBe("Created 9/25/2026, 3:52:49 PM by staff");
  });

  it("rolls over to the next day in venue time", () => {
    // 20:30 UTC on the 25th is 3:30 AM on the 26th in Phnom Penh.
    expect(
      issuedLine({ createdAt: "2026-09-25T20:30:00.000Z", createdBy: null, createdByName: null }),
    ).toBe("Created 9/26/2026, 3:30:00 AM");
  });

  it("shows nothing for a booking with no recorded creation time", () => {
    expect(issuedLine({ createdAt: null, createdBy: "3", createdByName: "Admin" })).toBeNull();
  });
});

/* New Booking summary (2026-10-01): one line per rate, "Court 1 · 1h × $12 =
 * $12". Slot rates arrive per half hour (live-courts halves the hourly rate),
 * so the line's rate is the hourly figure staff quote. */
describe("rateSummaryLines", () => {
  it("one rate is one line, at the hourly rate", () => {
    expect(rateSummaryLines([6, 6], 1)).toEqual([
      { minutes: 60, hourlyRate: 12, people: 1, amount: 12 },
    ]);
  });

  it("splits mixed rates in session order", () => {
    expect(rateSummaryLines([5, 5, 6, 6], 1)).toEqual([
      { minutes: 60, hourlyRate: 10, people: 1, amount: 10 },
      { minutes: 60, hourlyRate: 12, people: 1, amount: 12 },
    ]);
  });

  it("multiplies per person", () => {
    expect(rateSummaryLines([1.5, 1.5, 1.5], 4)).toEqual([
      { minutes: 90, hourlyRate: 3, people: 4, amount: 18 },
    ]);
  });

  it("is empty with no slots", () => {
    expect(rateSummaryLines([], 1)).toEqual([]);
  });
});

/* Pay on arrival is the default (2026-10-01): with "Pay now" off nothing about
 * payment is sent — no promo, credit, method or reference — even if staff
 * filled them in before switching it off. */
describe("newBookingPayment", () => {
  const filled = {
    paymentMethod: "cash" as const,
    payingWithCredit: true,
    needsRemainder: true,
    creditAmount: 3,
    redeemCode: "SAVE5",
    paymentReference: "R-1",
  };

  it("sends pay later and nothing else while Pay now is off", () => {
    expect(newBookingPayment({ ...filled, payNow: false })).toEqual({
      paymentMethod: "pay_later",
      remainderPaymentMethod: null,
      creditAmount: null,
      redeemCode: null,
      paymentReference: null,
    });
  });

  it("sends what staff chose once Pay now is on", () => {
    expect(newBookingPayment({ ...filled, payNow: true })).toEqual({
      paymentMethod: "credits",
      remainderPaymentMethod: "cash",
      creditAmount: 3,
      redeemCode: "SAVE5",
      paymentReference: "R-1",
    });
  });
});

/* Edit Booking (2026-10-01): an unpaid booking is paid from the drawer —
 * "Pay now" + Save sends this to the Mark as Paid endpoint after the edit is
 * saved. Replaces the separate Mark as Paid dialog. */
describe("settleUnpaidPayload", () => {
  const base = {
    paymentMethod: "cash" as const,
    dueAtCounter: 12,
    payingWithCredit: false,
    creditAtMax: true,
    creditApplied: 0,
    redeemCode: null,
    paymentReference: "",
  };

  it("pays the rest on the chosen method", () => {
    expect(settleUnpaidPayload({ ...base, paymentReference: " TX-1 " })).toEqual({
      status: "paid",
      paymentMethod: "cash",
      paymentReference: "TX-1",
      redeemCode: null,
      useCredit: false,
      creditAmount: null,
    });
  });

  it("sends no method when credit covers it all", () => {
    expect(
      settleUnpaidPayload({ ...base, dueAtCounter: 0, payingWithCredit: true, creditApplied: 12 }),
    ).toMatchObject({ paymentMethod: null, useCredit: true, creditAmount: null });
  });

  it("sends a typed credit amount and the promo code", () => {
    expect(
      settleUnpaidPayload({
        ...base,
        dueAtCounter: 7,
        payingWithCredit: true,
        creditAtMax: false,
        creditApplied: 5,
        redeemCode: "SAVE5",
      }),
    ).toMatchObject({ paymentMethod: "cash", useCredit: true, creditAmount: 5, redeemCode: "SAVE5" });
  });
});
