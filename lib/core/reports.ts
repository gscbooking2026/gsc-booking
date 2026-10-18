import { map, filter, sumBy, maxBy, orderBy } from "lodash-es";
import { prisma } from "@/lib/prisma";

/** Coupon usage report — per coupon.*/
export async function getCouponUsageReport() {
  const coupons = await prisma.coupon.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      // One active redemption per chain: a change deactivates the old one and
      // makes a new one, so leave out redemptions of replaced bookings
      // (2026-10-16). Real cancellations still count.
      redemptions: { where: { booking: { modifiedTo: { is: null } } } },
      branches: { include: { branch: true } },
    },
  });

  return map(coupons, (c) => ({
    id: c.id.toString(),
    redeemCode: c.redeemCode,
    name: c.name,
    discountType: c.discountType,
    discountValue: c.discountValue.toString(),
    status: c.status,
    maxUse: c.maxUse,
    usePerUser: c.usePerUser,
    branches: map(c.branches, (b) => b.branch.name),
    redemptionCount: c.redemptions.length,
    totalDiscountGiven: sumBy(c.redemptions, (r) => Number(r.discountAmount)),
  }));
}

/** Customer credit report — per customer, in/out totals from the ledger. */
export async function getCustomerCreditReport() {
  const customers = await prisma.customer.findMany({
    orderBy: { creditBalance: "desc" },
    include: { creditHistoryLogs: true },
  });

  return map(customers, (c) => {
    const totalIn = sumBy(
      filter(c.creditHistoryLogs, (l) => Number(l.amount) > 0),
      (l) => Number(l.amount),
    );
    const totalOut = sumBy(
      filter(c.creditHistoryLogs, (l) => Number(l.amount) < 0),
      (l) => Math.abs(Number(l.amount)),
    );
    const lastLog = maxBy(c.creditHistoryLogs, (l) => (l.createdAt ?? new Date(0)).getTime());
    const lastActivityAt = lastLog ? (lastLog.createdAt ?? new Date(0)) : null;

    return {
      id: c.id.toString(),
      name: c.name,
      currentBalance: c.creditBalance.toString(),
      totalIn,
      totalOut,
      entryCount: c.creditHistoryLogs.length,
      lastActivityAt: lastActivityAt?.toISOString() ?? null,
    };
  });
}

/** Customer booking report — per customer, booking counts and spend. */
export async function getCustomerBookingReport() {
  const customers = await prisma.customer.findMany({
    orderBy: { name: "asc" },
    include: { bookings: true },
  });

  // A changed booking is one booking (2026-10-16): the row a change replaced
  // is cancelled, but it's neither a cancellation nor another booking.
  const live = map(customers, (c) => {
    const replaced = new Set(
      c.bookings.flatMap((b) => (b.modifiedFromId != null ? [b.modifiedFromId.toString()] : [])),
    );
    return { ...c, bookings: filter(c.bookings, (b) => !replaced.has(b.id.toString())) };
  });
  const withBookings = filter(live, (c) => c.bookings.length > 0);

  const rows = map(withBookings, (c) => {
    const completed = filter(c.bookings, (b) => b.status === "completed").length;
    const cancelled = filter(c.bookings, (b) => b.status === "cancelled").length;
    const confirmed = filter(c.bookings, (b) => b.status === "paid").length;
    const totalSpent = sumBy(
      filter(c.bookings, (b) => b.status === "paid" || b.status === "completed"),
      (b) => Number(b.total),
    );

    return {
      id: c.id.toString(),
      name: c.name,
      totalBookings: c.bookings.length,
      confirmed,
      completed,
      cancelled,
      totalSpent,
    };
  });

  return orderBy(rows, ["totalBookings"], ["desc"]);
}

/**
 * Customer payment report — individual payment transactions, filterable.
 *
 * I4: scoped to `status: "confirmed"` — a `pending`, `expired` or `failed`
 * row is money that was never actually taken (an abandoned or failed ABA
 * checkout), and summing it into the totals here inflates every figure on
 * this report by however many checkouts customers started and never
 * finished. Phase 1 already had this gap (credit-package top-ups); phase 2's
 * booking-payment checkouts multiply the volume of abandoned rows.
 */
export async function getCustomerPaymentReport(filters: { dateFrom?: Date; dateTo?: Date; method?: string }) {
  const payments = await prisma.payment.findMany({
    where: {
      status: "confirmed",
      createdAt:
        filters.dateFrom || filters.dateTo
          ? { gte: filters.dateFrom, lte: filters.dateTo }
          : undefined,
      paymentMethod: filters.method ? { code: filters.method } : undefined,
    },
    orderBy: { createdAt: "desc" },
    include: { customer: true, booking: true, paymentMethod: true },
  });

  const byMethod = new Map<string, { count: number; total: number }>();
  for (const p of payments) {
    const key = p.paymentMethod.name;
    const entry = byMethod.get(key) ?? { count: 0, total: 0 };
    entry.count += 1;
    entry.total += Number(p.amount);
    byMethod.set(key, entry);
  }

  return {
    payments: map(payments, (p) => ({
      id: p.id.toString(),
      customerName: p.customer.name,
      bookingNo: p.booking?.no ?? null,
      method: p.paymentMethod.name,
      amount: p.amount.toString(),
      status: p.status,
      createdAt: p.createdAt?.toISOString() ?? null,
    })),
    byMethod: map([...byMethod.entries()], ([method, stats]) => ({ method, ...stats })),
  };
}
