import { z } from "zod";
import { map, orderBy, sumBy, uniq } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { venueWallClockToInstant } from "@/lib/time";
import { ACTIVE_BOOKING_WHERE } from "./booking-versions";

/*
 * Daily Sales report (2026-11-19) — one branch, one venue day, laid out like
 * a POS end-of-day receipt: Sale Summary, Sale Report (by payment method),
 * Discount Report (by promo), Category Report (court vs add-ons) and Product
 * Report (per court type and per add-on).
 *
 * Only paid bookings count (`paid` / `completed`, the version in force), and a
 * booking falls on the venue day it was made (`created_at`).
 */

export const dailySalesQuerySchema = z.object({
  branchId: z.string().regex(/^\d+$/, "Pick a branch"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
});

export type DailySalesQuery = z.infer<typeof dailySalesQuerySchema>;

/** One paid booking, reduced to what the report reads. */
export type DailySalesBooking = {
  no: string;
  createdAt: Date;
  source: string;
  subTotal: number;
  discountTotal: number;
  total: number;
  couponName: string | null;
  paymentMethod: { code: string; name: string } | null;
  /** What customer credit paid toward it (net of credit given back). */
  creditPaid: number;
  courtTypeName: string;
  /** 30-minute slots booked. */
  slotCount: number;
  addOns: { name: string; priceUnit: string; quantity: number; hours: number | null; amount: number }[];
};

export type ReportLine = { label: string; count?: number; unit?: "h"; amount: number };

function cents(n: number): number {
  return Math.round(n * 100) / 100;
}

function addTo(map: Map<string, ReportLine>, label: string, amount: number, count = 0, unit?: "h") {
  const line = map.get(label) ?? { label, count: 0, amount: 0, ...(unit ? { unit } : {}) };
  line.count = cents((line.count ?? 0) + count);
  line.amount = cents(line.amount + amount);
  map.set(label, line);
}

/** What the money of one booking was paid with — label shown on the report. */
function methodLabel(b: DailySalesBooking): string {
  if (!b.paymentMethod) return "Other";
  if (b.source === "mini_app" && b.paymentMethod.code === "khqr") return "ABA (Mini App)";
  return b.paymentMethod.name;
}

const CREDIT_LABEL = "Customer Credit";

/** Pure — builds every section from the day's paid bookings. */
export function summarizeDailySales(bookings: DailySalesBooking[]) {
  const sorted = orderBy(bookings, [(b) => b.createdAt.getTime(), "no"], ["asc", "asc"]);

  const grossSale = cents(sumBy(sorted, "subTotal"));
  const discount = cents(sumBy(sorted, "discountTotal"));
  const netSale = cents(sumBy(sorted, "total"));
  const count = sorted.length;

  // Sale Report — a split booking (part credit) counts under both methods.
  const byMethod = new Map<string, ReportLine>();
  for (const b of sorted) {
    const credit =
      b.paymentMethod?.code === "credits" ? b.total : Math.min(Math.max(b.creditPaid, 0), b.total);
    if (credit > 0) addTo(byMethod, CREDIT_LABEL, credit, 1);
    const rest = cents(b.total - credit);
    if (rest > 0) addTo(byMethod, methodLabel(b), rest, 1);
  }

  // Discount Report — by promo code name.
  const byDiscount = new Map<string, ReportLine>();
  for (const b of sorted) {
    if (b.discountTotal > 0) addTo(byDiscount, b.couponName ?? "Other discount", b.discountTotal);
  }

  // Product Report — court hours per court type, then each add-on.
  const courts = new Map<string, ReportLine>();
  const addOns = new Map<string, ReportLine>();
  for (const b of sorted) {
    const addOnsAmount = sumBy(b.addOns, "amount");
    addTo(courts, b.courtTypeName, cents(b.subTotal - addOnsAmount), b.slotCount / 2, "h");
    for (const a of b.addOns) {
      if (a.priceUnit === "hour") {
        addTo(addOns, `${a.name} (per hour)`, a.amount, a.quantity * (a.hours ?? 0), "h");
      } else {
        addTo(addOns, a.name, a.amount, a.quantity);
      }
    }
  }
  const courtLines = orderBy([...courts.values()], ["amount"], ["desc"]);
  const addOnLines = orderBy([...addOns.values()], ["amount"], ["desc"]);

  return {
    summary: {
      grossSale,
      discount,
      netSale,
      bookings: count,
      averageBooking: count ? cents(netSale / count) : 0,
      firstBookingNo: sorted[0]?.no ?? null,
      lastBookingNo: sorted[count - 1]?.no ?? null,
    },
    saleReport: orderBy([...byMethod.values()], ["amount"], ["desc"]),
    discountReport: orderBy([...byDiscount.values()], ["amount"], ["desc"]),
    categoryReport: [
      {
        label: "Court Booking",
        count: cents(sumBy(courtLines, (l) => l.count ?? 0)),
        unit: "h" as const,
        amount: cents(sumBy(courtLines, "amount")),
      },
      {
        label: "Add-ons",
        amount: cents(sumBy(addOnLines, "amount")),
      },
    ],
    productReport: [...courtLines, ...addOnLines],
  };
}

/** The branch picker — loaded by the page, since /api/admin/branches needs
 *  settings.manage and a report viewer may not have it. */
export async function listReportBranches() {
  const branches = await prisma.branch.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  return map(branches, (b) => ({ id: b.id.toString(), name: b.name }));
}

/** The day's paid bookings at one branch, then `summarizeDailySales`. */
export async function getDailySalesReport(query: DailySalesQuery) {
  const branchId = BigInt(query.branchId);
  const from = venueWallClockToInstant(query.date, "00:00");
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);

  const [branch, rows] = await Promise.all([
    prisma.branch.findUnique({ where: { id: branchId }, select: { name: true } }),
    prisma.booking.findMany({
      where: {
        branchId,
        status: { in: ["paid", "completed"] },
        createdAt: { gte: from, lt: to },
        AND: [ACTIVE_BOOKING_WHERE],
      },
      select: {
        id: true,
        no: true,
        customerId: true,
        createdAt: true,
        source: true,
        subTotal: true,
        discountTotal: true,
        total: true,
        coupon: { select: { name: true } },
        paymentMethod: { select: { code: true, name: true } },
        court: { select: { courtType: { select: { name: true } } } },
        _count: { select: { bookingSlots: true } },
        bookingAddOns: { select: { name: true, priceUnit: true, quantity: true, hours: true, amount: true } },
      },
    }),
  ]);

  // Credit paid, read over each booking's whole chain (a modified booking
  // keeps its `no`; its credit may sit on the row it replaced). Debits are
  // negative in the ledger, credit given back positive — the net is what
  // credit still pays.
  const nos = uniq(map(rows, "no"));
  const ledger = nos.length
    ? await prisma.creditHistoryLog.findMany({
        where: { booking: { no: { in: nos } } },
        select: { amount: true, booking: { select: { no: true, customerId: true } } },
      })
    : [];
  const creditByChain = new Map<string, number>();
  for (const l of ledger) {
    if (!l.booking) continue;
    const key = `${l.booking.no}|${l.booking.customerId}`;
    creditByChain.set(key, (creditByChain.get(key) ?? 0) - Number(l.amount));
  }

  const bookings: DailySalesBooking[] = map(rows, (r) => ({
    no: r.no,
    createdAt: r.createdAt ?? from,
    source: r.source,
    subTotal: Number(r.subTotal),
    discountTotal: Number(r.discountTotal),
    total: Number(r.total),
    couponName: r.coupon?.name ?? null,
    paymentMethod: r.paymentMethod,
    creditPaid: cents(creditByChain.get(`${r.no}|${r.customerId}`) ?? 0),
    courtTypeName: r.court.courtType.name,
    slotCount: r._count.bookingSlots,
    addOns: map(r.bookingAddOns, (a) => ({
      name: a.name,
      priceUnit: a.priceUnit,
      quantity: a.quantity,
      hours: a.hours == null ? null : Number(a.hours),
      amount: Number(a.amount),
    })),
  }));

  return {
    branchName: branch?.name ?? null,
    date: query.date,
    ...summarizeDailySales(bookings),
  };
}
