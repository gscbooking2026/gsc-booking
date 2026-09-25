import { describe, expect, it } from "vitest";
import {
  canCancelBooking,
  drawerMode,
  drawerCredit,
  formFromBooking,
  isReadOnlyExempt,
  maxCreditFor,
} from "./walkin-drawer";

/* Live Courts now opens a booked cell straight into this drawer, so the drawer
 * carries the Cancel action the booking detail dialog used to own. The gate has
 * to stay exactly what that dialog enforced: cancelling is for a booking that
 * currently HOLDS its court hours, and only `confirmed` does.
 *
 * Getting this wrong is not cosmetic in either direction. Too loose and staff
 * "cancel" a booking that already gave its slots back — cancelBooking hands the
 * coupon use back a second time and, where the caller opts into a refund, can
 * pay it out again. Too tight and a no-show's court stays blocked with no way to
 * free it from the board. */
describe("canCancelBooking", () => {
  it("allows cancelling a confirmed booking", () => {
    expect(canCancelBooking("confirmed")).toBe(true);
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
      status: "confirmed",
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
