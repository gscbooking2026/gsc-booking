import { z } from "zod";
import { compact, map, orderBy, sumBy, uniq } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/format";
import { reportRangeError, reportStamp, reportWindow } from "./daily-sales-range";
import { sendTelegramPhoto } from "@/lib/telegram/bot";
import { ACTIVE_BOOKING_WHERE } from "./booking-versions";
import { escapeHtml, telegramErrorHint } from "./booking-notice";

/*
 * Daily Sales report (2026-11-19) — one branch, one venue day, laid out like
 * a POS end-of-day receipt: Sale Summary (court vs add-ons, the totals and
 * cancellations — 2026-11-21), Payment Method (was Sale Report),
 * Discount (by promo), Source of Sale and Item Report (per court type
 * and per add-on; was Product Report).
 *
 * Only paid bookings count (`paid` / `completed`, the version in force), and a
 * booking falls on the venue day it was made (`created_at`).
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** One branch, From / To venue date + time (2026-12-02; was one `date`). */
export const dailySalesQuerySchema = z
  .object({
    branchId: z.string().regex(/^\d+$/, "Pick a branch"),
    fromDate: z.string().regex(DATE, "Pick a From date"),
    fromTime: z.string().regex(TIME, "Pick a From time"),
    toDate: z.string().regex(DATE, "Pick a To date"),
    toTime: z.string().regex(TIME, "Pick a To time"),
  })
  .superRefine((q, ctx) => {
    const error = reportRangeError(q);
    if (error) ctx.addIssue({ code: "custom", message: error });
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
  /** Saved on the booking, after discount (2026-11-27): the court part and
   *  the add-ons part of `total`. */
  bookingTotal: number;
  addOnsTotal: number;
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

/** A count and its money — the Sale Summary's Cancelled row. */
export type CountAmount = { count: number; amount: number };

/** What the day's paid bookings can't say (2026-11-21): real cancels at the
 *  branch, and the day's confirmed credit top-ups (2026-11-26). A top-up has
 *  no branch, so every branch's report shows all of them — and it is not a
 *  sale: the credit is sold when a booking spends it. */
export type DailySalesExtras = { cancelled: CountAmount; topUp: CountAmount };

const NO_EXTRAS: DailySalesExtras = { cancelled: { count: 0, amount: 0 }, topUp: { count: 0, amount: 0 } };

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
  if (b.source === "mini_app" && b.paymentMethod.code === "khqr") return "ABA KHQR (Mini App)";
  return b.paymentMethod.name;
}

const CREDIT_LABEL = "Customer Credit";

/** bookings.source stores the Settings › Source name; the fixed codes get a
 *  readable label. */
const SOURCE_LABELS: Record<string, string> = {
  mini_app: "Mini App",
  walk_in: "Walk-in",
  phone_call: "Phone call",
};

/** Pure — builds every section from the day's paid bookings; `extras` adds
 *  the cancelled row to the Sale Summary. */
export function summarizeDailySales(
  bookings: DailySalesBooking[],
  extras: DailySalesExtras = NO_EXTRAS,
) {
  const sorted = orderBy(bookings, [(b) => b.createdAt.getTime(), "no"], ["asc", "asc"]);

  // Numbers are given when a booking is paid (2026-12-16), so the order they
  // were made in isn't always the order of their numbers.
  const byNo = orderBy(bookings, [(b) => b.no.length, "no"], ["asc", "asc"]);

  const grossSale = cents(sumBy(sorted, "subTotal"));
  const discount = cents(sumBy(sorted, "discountTotal"));
  const netSale = cents(sumBy(sorted, "total"));
  // Net Sale split (2026-11-27) — read from the totals saved on each booking.
  const netCourtBooking = cents(sumBy(sorted, "bookingTotal"));
  const netAddOns = cents(sumBy(sorted, "addOnsTotal"));
  const count = sorted.length;

  // Payment Method (was Sale Report) — a split booking (part credit) counts under both methods.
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

  // Source Report — where each booking came from (2026-11-19).
  const bySource = new Map<string, ReportLine>();
  for (const b of sorted) addTo(bySource, SOURCE_LABELS[b.source] ?? b.source, b.total, 1);

  // Item Report — court hours per court type, then each add-on.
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
      // Court vs add-ons (was the Category Report, 2026-11-21): together they
      // make the gross sale.
      courtBooking: {
        hours: cents(sumBy(courtLines, (l) => l.count ?? 0)),
        amount: cents(sumBy(courtLines, "amount")),
      },
      addOns: cents(sumBy(addOnLines, "amount")),
      grossSale,
      discount,
      netSale,
      // Net Sale after discount, court vs add-ons: together they make it.
      netCourtBooking,
      netAddOns,
      // Paid bookings MADE this day — what the money and the average are over.
      bookings: count,
      averageBooking: count ? cents(netSale / count) : 0,
      // Paid bookings MADE this day (2026-11-26): a booking made today for
      // tomorrow counts today, like its money.
      numberOfBookings: count,
      // Not part of the sale: a cancel gave its slot (and money) back.
      cancelled: extras.cancelled,
      // Credit bought this day, all branches — outside Gross Sale.
      topUp: extras.topUp,
      firstBookingNo: byNo[0]?.no ?? null,
      lastBookingNo: byNo[count - 1]?.no ?? null,
    },
    saleReport: orderBy([...byMethod.values()], ["amount"], ["desc"]),
    discountReport: orderBy([...byDiscount.values()], ["amount"], ["desc"]),
    sourceReport: orderBy([...bySource.values()], ["amount"], ["desc"]),
    // Per court type and per add-on, printed under Court Booking and Add-ons
    // in the Sale Summary (was the Item Report section — 2026-11-26).
    courtItems: courtLines,
    addOnItems: addOnLines,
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

/** The range's paid bookings at one branch, then `summarizeDailySales`. */
export async function getDailySalesReport(query: DailySalesQuery) {
  const branchId = BigInt(query.branchId);
  const { from, to } = reportWindow(query);

  const [branch, rows, cancelled, topUp] = await Promise.all([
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
        bookingTotal: true,
        addOnsTotal: true,
        coupon: { select: { name: true } },
        paymentMethod: { select: { code: true, name: true } },
        court: { select: { courtType: { select: { name: true } } } },
        _count: { select: { bookingSlots: true } },
        bookingAddOns: { select: { name: true, priceUnit: true, quantity: true, hours: true, amount: true } },
      },
    }),
    // Real cancels (a customer's or staff's Cancel) at the branch, on the day
    // they were cancelled. A row a Modify replaced is stored `cancelled` too;
    // ACTIVE_BOOKING_WHERE leaves it out. No cancelled_at column — a
    // cancelled booking is never written again, so updated_at is the cancel.
    prisma.booking.aggregate({
      where: {
        branchId,
        status: "cancelled",
        updatedAt: { gte: from, lt: to },
        AND: [ACTIVE_BOOKING_WHERE],
      },
      _count: true,
      _sum: { total: true },
    }),
    // Confirmed credit top-ups made this day, any branch (a top-up has none).
    prisma.payment.aggregate({
      where: {
        purpose: "topup",
        status: "confirmed",
        createdAt: { gte: from, lt: to },
      },
      _count: true,
      _sum: { amount: true },
    }),
  ]);

  // Credit paid, read over each booking's whole chain (a modified booking
  // keeps its `no`; its credit may sit on the row it replaced). Debits are
  // negative in the ledger, credit given back positive — the net is what
  // credit still pays.
  const nos = uniq(compact(map(rows, "no")));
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
    no: r.no ?? "", // a paid booking always has one
    createdAt: r.createdAt ?? from,
    source: r.source,
    subTotal: Number(r.subTotal),
    discountTotal: Number(r.discountTotal),
    total: Number(r.total),
    bookingTotal: Number(r.bookingTotal),
    addOnsTotal: Number(r.addOnsTotal),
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
    reportFrom: reportStamp(query.fromDate, query.fromTime),
    reportTo: reportStamp(query.toDate, query.toTime),
    ...summarizeDailySales(bookings, {
      cancelled: { count: cancelled._count, amount: cents(Number(cancelled._sum.total ?? 0)) },
      topUp: { count: topUp._count, amount: cents(Number(topUp._sum.amount ?? 0)) },
    }),
  };
}

/*
 * Share to Telegram (2026-11-19): the same receipt drawn as a PNG
 * (daily-sales-image.tsx) and posted to the branch's Booking Update group.
 */

export type DailySalesReport = Awaited<ReturnType<typeof getDailySalesReport>>;

/** One printed line of the receipt, top to bottom. */
export type ReceiptRow =
  | { kind: "title"; text: string }
  | { kind: "text"; text: string }
  | { kind: "rule" }
  | { kind: "heading"; text: string }
  | { kind: "row"; label: string; count?: string; amount: string; indent?: true }
  | { kind: "total"; amount: string };

function lineCount(l: ReportLine): string {
  if (l.count == null || l.count === 0) return "";
  return l.unit === "h" ? `${l.count}h` : String(l.count);
}

/** `money` formats each amount and the total (Discount prints "-$14.00"). */
function section(
  title: string,
  lines: ReportLine[],
  showCount = true,
  money: (n: number) => string = formatCurrency,
): ReceiptRow[] {
  const out: ReceiptRow[] = [{ kind: "heading", text: title }];
  if (lines.length === 0) return [...out, { kind: "text", text: "None" }];
  for (const l of lines) {
    out.push({
      kind: "row",
      label: l.label,
      count: showCount ? lineCount(l) : undefined,
      amount: money(l.amount),
    });
  }
  out.push({ kind: "total", amount: money(sumBy(lines, "amount")) });
  return out;
}

/** The lines under Court Booking / Add-ons, indented. */
function items(lines: ReportLine[]): ReceiptRow[] {
  return lines.map((l) => ({
    kind: "row",
    label: l.label,
    count: lineCount(l),
    amount: formatCurrency(l.amount),
    indent: true,
  }));
}

/** "12h", "1.5h"; blank for none. */
export function hoursLabel(hours: number): string {
  return hours ? `${hours}h` : "";
}

/** The Sale Summary's Discount, as money taken off: "-$14.00" ("$0.00" for none). */
export function discountLabel(discount: number): string {
  return discount > 0 ? `-${formatCurrency(discount)}` : formatCurrency(0);
}

/** Pure — the receipt, line by line. `printedAt` is passed in so tests are
 *  stable. */
export function receiptRows(report: DailySalesReport, printedAt: string): ReceiptRow[] {
  const s = report.summary;
  const row = (label: string, amount: string, count?: string): ReceiptRow => ({
    kind: "row",
    label,
    ...(count !== undefined ? { count } : {}),
    amount,
  });
  return [
    { kind: "title", text: "Grand Sports Center" },
    { kind: "rule" },
    { kind: "text", text: `Printed At: ${printedAt}` },
    { kind: "text", text: `Branch: ${report.branchName ?? "—"}` },
    { kind: "text", text: `Report From: ${report.reportFrom}` },
    { kind: "text", text: `Report To: ${report.reportTo}` },
    { kind: "rule" },
    { kind: "heading", text: "Sale Summary" },
    row("Number of Bookings", String(s.numberOfBookings)),
    row("Court Booking", formatCurrency(s.courtBooking.amount), hoursLabel(s.courtBooking.hours)),
    ...items(report.courtItems),
    row("Add-ons", formatCurrency(s.addOns)),
    ...items(report.addOnItems),
    row("Gross Sale", formatCurrency(s.grossSale)),
    row("Discount", discountLabel(s.discount)),
    row("Net Sale", formatCurrency(s.netSale)),
    { kind: "row", label: "Court Booking", amount: formatCurrency(s.netCourtBooking), indent: true },
    { kind: "row", label: "Add-ons", amount: formatCurrency(s.netAddOns), indent: true },
    row("Ave Booking", formatCurrency(s.averageBooking)),
    row("Cancelled Bookings", formatCurrency(s.cancelled.amount), String(s.cancelled.count)),
    row("First Booking", s.firstBookingNo ?? "—"),
    row("Last Booking", s.lastBookingNo ?? "—"),
    row("Top-up Credit", formatCurrency(s.topUp.amount), String(s.topUp.count)),
    ...section("Payment Method", report.saleReport),
    ...section("Discount", report.discountReport, false, discountLabel),
    ...section("Source of Sale", report.sourceReport),
  ];
}

const PRINTED_AT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Phnom_Penh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

export type ShareResult = { ok: true } | { ok: false; status: number; error: string };

/** Builds the report, draws it and posts the picture to the branch's Booking
 *  Update group. Unlike the booking notices this reports failure — staff
 *  pressed a button and need to know why nothing arrived. */
export async function shareDailySalesReport(query: DailySalesQuery): Promise<ShareResult> {
  const branch = await prisma.branch.findFirst({
    where: { id: BigInt(query.branchId), deletedAt: null },
    select: { bookingUpdateChatId: true },
  });
  if (!branch) return { ok: false, status: 404, error: "Branch not found." };
  if (!branch.bookingUpdateChatId) {
    return {
      ok: false,
      status: 400,
      error: "This branch has no Booking Update Chat ID. Set it in Settings › Branches.",
    };
  }

  const report = await getDailySalesReport(query);
  const printedAt = PRINTED_AT.format(new Date()).replace(",", "").toUpperCase();
  // Imported here so the image renderer only loads when a report is shared.
  const { renderDailySalesPng } = await import("./daily-sales-image");
  const png = await renderDailySalesPng(receiptRows(report, printedAt));
  const caption =
    `📊 <b>DAILY SALES — ${escapeHtml(report.branchName ?? "")}</b>\n` +
    `${report.reportFrom} → ${report.reportTo}`;
  const result = await sendTelegramPhoto(
    branch.bookingUpdateChatId,
    png,
    caption,
    `daily-sales-${query.fromDate}_${query.toDate}.png`,
  );
  if (result.ok) return result;
  return { ok: false, status: 502, error: telegramErrorHint(result.error) };
}
