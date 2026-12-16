import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const { summarizeDailySales, dailySalesQuerySchema, receiptRows } = await import("./daily-sales");
const { reportWindow } = await import("./daily-sales-range");
type Booking = Parameters<typeof summarizeDailySales>[0][number];

const CASH = { code: "cash", name: "Cash" };
const KHQR = { code: "khqr", name: "KHQR" };
const CREDITS = { code: "credits", name: "Credits" };

function booking(over: Partial<Booking>): Booking {
  return {
    no: "BK-1",
    createdAt: new Date("2026-11-19T03:00:00Z"),
    source: "walk_in",
    subTotal: 20,
    discountTotal: 0,
    total: 20,
    bookingTotal: 20,
    addOnsTotal: 0,
    couponName: null,
    paymentMethod: CASH,
    creditPaid: 0,
    courtTypeName: "Badminton",
    slotCount: 2,
    addOns: [],
    ...over,
  };
}

describe("summarizeDailySales", () => {
  it("is all zero for a day with no paid booking", () => {
    const r = summarizeDailySales([]);
    expect(r.summary).toEqual({
      courtBooking: { hours: 0, amount: 0 },
      addOns: 0,
      grossSale: 0,
      discount: 0,
      netSale: 0,
      netCourtBooking: 0,
      netAddOns: 0,
      bookings: 0,
      averageBooking: 0,
      numberOfBookings: 0,
      cancelled: { count: 0, amount: 0 },
      topUp: { count: 0, amount: 0 },
      firstBookingNo: null,
      lastBookingNo: null,
    });
    expect(r.saleReport).toEqual([]);
    expect(r.courtItems).toEqual([]);
    expect(r.addOnItems).toEqual([]);
  });

  it("reads first and last off the numbers, not the time made", () => {
    // GSC-10000 was made first but paid last.
    const r = summarizeDailySales([
      booking({ no: "GSC-10000", createdAt: new Date("2026-11-19T02:00:00Z") }),
      booking({ no: "GSC-9999", createdAt: new Date("2026-11-19T09:00:00Z") }),
    ]);
    expect(r.summary).toMatchObject({ firstBookingNo: "GSC-9999", lastBookingNo: "GSC-10000" });
  });

  it("adds up the summary, first and last booking by number", () => {
    const r = summarizeDailySales([
      booking({ no: "BK-3", createdAt: new Date("2026-11-19T09:00:00Z"), subTotal: 40, discountTotal: 4, total: 36 }),
      booking({ no: "BK-2", createdAt: new Date("2026-11-19T02:00:00Z"), subTotal: 20, total: 20 }),
    ]);
    expect(r.summary).toMatchObject({
      grossSale: 60,
      discount: 4,
      netSale: 56,
      bookings: 2,
      averageBooking: 28,
      firstBookingNo: "BK-2",
      lastBookingNo: "BK-3",
    });
  });

  it("splits a part-credit booking across Customer Credit and its method", () => {
    const r = summarizeDailySales([
      booking({ total: 30, subTotal: 30, paymentMethod: KHQR, creditPaid: 10 }),
      booking({ total: 15, subTotal: 15, paymentMethod: CREDITS, creditPaid: 15 }),
      booking({ total: 25, subTotal: 25, paymentMethod: KHQR, source: "mini_app" }),
      booking({ total: 5, subTotal: 5 }),
    ]);
    expect(r.saleReport).toEqual([
      { label: "Customer Credit", count: 2, amount: 25 },
      { label: "ABA KHQR (Mini App)", count: 1, amount: 25 },
      { label: "KHQR", count: 1, amount: 20 },
      { label: "Cash", count: 1, amount: 5 },
    ]);
    // The method lines add up to the net sale.
    expect(r.saleReport.reduce((s, l) => s + l.amount, 0)).toBe(r.summary.netSale);
  });

  it("groups discounts by promo name", () => {
    const r = summarizeDailySales([
      booking({ discountTotal: 3, couponName: "LADY NIGHT" }),
      booking({ discountTotal: 2, couponName: "LADY NIGHT" }),
      booking({ discountTotal: 1, couponName: null }),
    ]);
    expect(r.discountReport).toEqual([
      { label: "LADY NIGHT", count: 0, amount: 5 },
      { label: "Other discount", count: 0, amount: 1 },
    ]);
  });

  it("groups net sale by booking source", () => {
    const r = summarizeDailySales([
      booking({ total: 20, source: "mini_app" }),
      booking({ total: 10, source: "walk_in" }),
      booking({ total: 15, source: "mini_app" }),
      booking({ total: 8, source: "Facebook" }),
    ]);
    expect(r.sourceReport).toEqual([
      { label: "Mini App", count: 2, amount: 35 },
      { label: "Walk-in", count: 1, amount: 10 },
      { label: "Facebook", count: 1, amount: 8 },
    ]);
  });

  it("splits gross into court hours per court type and add-ons", () => {
    const r = summarizeDailySales([
      booking({
        subTotal: 62,
        courtTypeName: "Badminton",
        slotCount: 4,
        addOns: [
          { name: "Coach", priceUnit: "hour", quantity: 1, hours: 2, amount: 20 },
          { name: "Water", priceUnit: "booking", quantity: 2, hours: null, amount: 2 },
        ],
      }),
      booking({ subTotal: 30, courtTypeName: "Pickleball", slotCount: 3 }),
    ]);
    expect(r.courtItems).toEqual([
      { label: "Badminton", count: 2, unit: "h", amount: 40 },
      { label: "Pickleball", count: 1.5, unit: "h", amount: 30 },
    ]);
    expect(r.addOnItems).toEqual([
      { label: "Coach (per hour)", count: 2, unit: "h", amount: 20 },
      { label: "Water", count: 2, amount: 2 },
    ]);
    // Court Booking + Add-ons in the Sale Summary = gross sale.
    expect(r.summary.courtBooking).toEqual({ hours: 3.5, amount: 70 });
    expect(r.summary.addOns).toBe(22);
    expect(r.summary.courtBooking.amount + r.summary.addOns).toBe(r.summary.grossSale);
  });

  it("splits net sale into court and add-ons from the saved after-discount totals (2026-11-27)", () => {
    const r = summarizeDailySales([
      // Court $40, Coach $20 + Water $2, 10% promo = $6 off ($4 court, $2 add-ons).
      booking({ subTotal: 62, discountTotal: 6, total: 56, bookingTotal: 36, addOnsTotal: 20 }),
      booking({ subTotal: 30, total: 30, bookingTotal: 30, addOnsTotal: 0 }),
    ]);
    expect(r.summary.netCourtBooking).toBe(66);
    expect(r.summary.netAddOns).toBe(20);
    expect(r.summary.netCourtBooking + r.summary.netAddOns).toBe(r.summary.netSale);
  });

  it("carries cancels and top-ups without touching the sale; counts bookings made this day", () => {
    const r = summarizeDailySales([booking({ subTotal: 20, total: 20 })], {
      cancelled: { count: 2, amount: 36 },
      topUp: { count: 3, amount: 60 },
    });
    expect(r.summary.cancelled).toEqual({ count: 2, amount: 36 });
    expect(r.summary.topUp).toEqual({ count: 3, amount: 60 });
    expect(r.summary.numberOfBookings).toBe(1);
    expect(r.summary.averageBooking).toBe(20);
    expect(r.summary.netSale).toBe(20);
    expect(r.summary.grossSale).toBe(20);
  });
});

describe("dailySalesQuerySchema", () => {
  const ok = { branchId: "1", fromDate: "2026-12-02", fromTime: "00:00", toDate: "2026-12-08", toTime: "23:59" };
  const parse = (q: object) => dailySalesQuerySchema.safeParse({ ...ok, ...q });

  it("needs a branch and From / To dates and times", () => {
    expect(parse({}).success).toBe(true);
    expect(parse({ branchId: "" }).success).toBe(false);
    expect(parse({ fromDate: "02/12/2026" }).success).toBe(false);
    expect(parse({ toTime: "24:00" }).success).toBe(false);
  });

  it("needs To after From, any length", () => {
    // A night shift across midnight is fine.
    expect(parse({ fromDate: "2026-12-02", fromTime: "18:00", toDate: "2026-12-03", toTime: "02:00" }).success).toBe(true);
    expect(parse({ toDate: "2026-12-02", toTime: "00:00", fromTime: "00:30" }).error?.issues[0]?.message).toBe(
      "To must be after From.",
    );
    expect(parse({ fromDate: "2026-01-01", toDate: "2026-12-31" }).success).toBe(true);
  });
});

describe("reportWindow", () => {
  it("covers venue time, To through the end of its minute", () => {
    const w = reportWindow({ fromDate: "2026-12-02", fromTime: "00:00", toDate: "2026-12-08", toTime: "23:59" });
    expect(w.from.toISOString()).toBe("2026-12-01T17:00:00.000Z");
    expect(w.to.toISOString()).toBe("2026-12-08T17:00:00.000Z");
  });
});

describe("receiptRows", () => {
  const report = {
    branchName: "Toul Kork",
    reportFrom: "2026-11-19 12:00 AM",
    reportTo: "2026-11-19 11:59 PM",
    ...summarizeDailySales([
      booking({
        no: "GSC-1",
        subTotal: 22,
        discountTotal: 2,
        total: 20,
        bookingTotal: 18.5,
        addOnsTotal: 1.5,
        couponName: "LADY NIGHT",
        addOns: [{ name: "Water", priceUnit: "booking", quantity: 2, hours: null, amount: 2 }],
      }),
    ], { cancelled: { count: 1, amount: 12 }, topUp: { count: 3, amount: 60 } }),
  };
  const rows = receiptRows(report, "2026-11-19 09:40 PM");

  it("prints the header, then every section in receipt order", () => {
    expect(rows.slice(0, 4)).toEqual([
      { kind: "title", text: "Grand Sports Center" },
      { kind: "rule" },
      { kind: "text", text: "Printed At: 2026-11-19 09:40 PM" },
      { kind: "text", text: "Branch: Toul Kork" },
    ]);
    const headings = rows.filter((r) => r.kind === "heading").map((r) => (r.kind === "heading" ? r.text : ""));
    expect(headings).toEqual(["Sale Summary", "Payment Method", "Discount", "Source of Sale"]);
  });

  it("carries the figures, with counts and a total per section", () => {
    expect(rows).toContainEqual({ kind: "row", label: "Gross Sale", amount: "$22.00" });
    expect(rows).toContainEqual({ kind: "row", label: "Net Sale", amount: "$20.00" });
    expect(rows).toContainEqual({ kind: "row", label: "LADY NIGHT", count: undefined, amount: "-$2.00" });
    expect(rows).toContainEqual({ kind: "total", amount: "-$2.00" });
    expect(rows).toContainEqual({ kind: "row", label: "Water", count: "2", amount: "$2.00", indent: true });
    expect(rows.filter((r) => r.kind === "total")).toHaveLength(3);
  });

  it("opens the Sale Summary with the booking count, court vs add-ons with their items, discount as minus, then cancels", () => {
    const start = rows.findIndex((r) => r.kind === "heading" && r.text === "Sale Summary");
    expect(rows.slice(start + 1, start + 16)).toEqual([
      { kind: "row", label: "Number of Bookings", amount: "1" },
      { kind: "row", label: "Court Booking", count: "1h", amount: "$20.00" },
      { kind: "row", label: "Badminton", count: "1h", amount: "$20.00", indent: true },
      { kind: "row", label: "Add-ons", amount: "$2.00" },
      { kind: "row", label: "Water", count: "2", amount: "$2.00", indent: true },
      { kind: "row", label: "Gross Sale", amount: "$22.00" },
      { kind: "row", label: "Discount", amount: "-$2.00" },
      { kind: "row", label: "Net Sale", amount: "$20.00" },
      { kind: "row", label: "Court Booking", amount: "$18.50", indent: true },
      { kind: "row", label: "Add-ons", amount: "$1.50", indent: true },
      { kind: "row", label: "Ave Booking", amount: "$20.00" },
      { kind: "row", label: "Cancelled Bookings", count: "1", amount: "$12.00" },
      { kind: "row", label: "First Booking", amount: "GSC-1" },
      { kind: "row", label: "Last Booking", amount: "GSC-1" },
      { kind: "row", label: "Top-up Credit", count: "3", amount: "$60.00" },
    ]);
  });

});
