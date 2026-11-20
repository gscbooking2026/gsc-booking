import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const { summarizeDailySales, dailySalesQuerySchema, receiptRows } = await import("./daily-sales");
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
      grossSale: 0,
      discount: 0,
      netSale: 0,
      bookings: 0,
      averageBooking: 0,
      firstBookingNo: null,
      lastBookingNo: null,
    });
    expect(r.saleReport).toEqual([]);
    expect(r.productReport).toEqual([]);
  });

  it("adds up the summary, first and last booking by time made", () => {
    const r = summarizeDailySales([
      booking({ no: "BK-3", createdAt: new Date("2026-11-19T09:00:00Z"), subTotal: 40, discountTotal: 4, total: 36 }),
      booking({ no: "BK-2", createdAt: new Date("2026-11-19T02:00:00Z"), subTotal: 20, total: 20 }),
    ]);
    expect(r.summary).toEqual({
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
    expect(r.productReport).toEqual([
      { label: "Badminton", count: 2, unit: "h", amount: 40 },
      { label: "Pickleball", count: 1.5, unit: "h", amount: 30 },
      { label: "Coach (per hour)", count: 2, unit: "h", amount: 20 },
      { label: "Water", count: 2, amount: 2 },
    ]);
    expect(r.categoryReport).toEqual([
      { label: "Court Booking", count: 3.5, unit: "h", amount: 70 },
      { label: "Add-ons", amount: 22 },
    ]);
    // Category total = gross sale, like the receipt.
    expect(r.categoryReport[0].amount + r.categoryReport[1].amount).toBe(r.summary.grossSale);
  });
});

describe("dailySalesQuerySchema", () => {
  it("needs a branch and a YYYY-MM-DD date", () => {
    expect(dailySalesQuerySchema.safeParse({ branchId: "1", date: "2026-11-19" }).success).toBe(true);
    expect(dailySalesQuerySchema.safeParse({ branchId: "", date: "2026-11-19" }).success).toBe(false);
    expect(dailySalesQuerySchema.safeParse({ branchId: "1", date: "19/11/2026" }).success).toBe(false);
  });
});

describe("receiptRows", () => {
  const report = {
    branchName: "Toul Kork",
    date: "2026-11-19",
    ...summarizeDailySales([
      booking({
        no: "GSC-1",
        subTotal: 22,
        discountTotal: 2,
        total: 20,
        couponName: "LADY NIGHT",
        addOns: [{ name: "Water", priceUnit: "booking", quantity: 2, hours: null, amount: 2 }],
      }),
    ]),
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
    expect(headings).toEqual(["Sale Summary", "Sale Report", "Discount Report", "Source Report", "Category Report", "Product Report"]);
  });

  it("carries the figures, with counts and a total per section", () => {
    expect(rows).toContainEqual({ kind: "row", label: "Gross Sale", amount: "$22.00" });
    expect(rows).toContainEqual({ kind: "row", label: "Net Sale", amount: "$20.00" });
    expect(rows).toContainEqual({ kind: "row", label: "LADY NIGHT", count: undefined, amount: "$2.00" });
    expect(rows).toContainEqual({ kind: "row", label: "Water", count: "2", amount: "$2.00" });
    expect(rows.filter((r) => r.kind === "total")).toHaveLength(5);
  });
});
