import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hhmmToDate } from "@/lib/time";

/**
 * The session a `modified` row held before its slots were freed
 * (`bookings.previous_session`, written by finalizeModificationTx).
 */
export type PreviousSession = {
  courtId: string;
  courtCode: string;
  date: string; // YYYY-MM-DD
  hours: string[]; // HH:MM, sorted
};

/** Reads `bookings.previous_session` defensively: null unless it has the
 *  expected shape (it's a JSON column, so nothing else guarantees it). */
export function parsePreviousSession(value: unknown): PreviousSession | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (
    typeof v.courtId !== "string" ||
    typeof v.courtCode !== "string" ||
    typeof v.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v.date) ||
    !Array.isArray(v.hours) ||
    !v.hours.every((h) => typeof h === "string" && /^\d{2}:\d{2}$/.test(h))
  ) {
    return null;
  }
  return { courtId: v.courtId, courtCode: v.courtCode, date: v.date, hours: v.hours as string[] };
}

/**
 * A booking's slots as `{ slotDate, hour }`, the way booking_slots stores
 * them: its own slot rows when it has any, else the session it held before a
 * change freed them (`previous_session`). [] when neither is there.
 */
export function sessionSlots(b: {
  bookingSlots: { slotDate: Date; hour: Date }[];
  previousSession?: unknown;
}): { slotDate: Date; hour: Date }[] {
  if (b.bookingSlots.length > 0) return b.bookingSlots;
  const prev = parsePreviousSession(b.previousSession);
  if (!prev) return [];
  const slotDate = new Date(`${prev.date}T00:00:00.000Z`);
  return prev.hours.map((h) => ({ slotDate, hour: hhmmToDate(h) }));
}

/** A paid Mini App booking can be changed this many times. */
export const MAX_BOOKING_MODIFICATIONS = 2;

/**
 * A modified booking keeps its old row (status `modified`) and gets a new row
 * with the same `no`. Lists, reports and counts show only the active version:
 * not the replaced row, and not a change that is still being paid for or that
 * failed (those have a `referenceBookingId` and are pending / failed). While a
 * KHQR change is in flight the old row stays the visible one.
 */
export const ACTIVE_BOOKING_WHERE: Prisma.BookingWhereInput = {
  status: { not: "modified" },
  NOT: { referenceBookingId: { not: null }, status: { in: ["pending", "failed"] } },
};

export function isActiveVersion(b: {
  status: string;
  referenceBookingId: bigint | null;
}): boolean {
  if (b.status === "modified") return false;
  if (b.referenceBookingId !== null && (b.status === "pending" || b.status === "failed")) {
    return false;
  }
  return true;
}

/** Every row of a booking's chain (same `no`, same customer), failed attempts
 *  excluded, oldest version first. [] when the booking doesn't exist. */
export async function bookingChainIdsTx(
  tx: Prisma.TransactionClient,
  bookingId: bigint,
): Promise<bigint[]> {
  const booking = await tx.booking.findUnique({
    where: { id: bookingId },
    select: { no: true, customerId: true },
  });
  if (!booking) return [];
  const rows = await tx.booking.findMany({
    where: { no: booking.no, customerId: booking.customerId, status: { not: "failed" } },
    orderBy: [{ modifiedCount: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** For an old booking id, the id of its chain's active row. null when the
 *  booking isn't that customer's. */
export async function resolveActiveBookingId(
  bookingId: bigint,
  customerId: bigint,
): Promise<bigint | null> {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: { id: true, no: true, customerId: true },
  });
  if (!booking || booking.customerId !== customerId) return null;
  const chain = await prisma.booking.findMany({
    where: { no: booking.no, customerId },
    orderBy: [{ modifiedCount: "desc" }, { id: "desc" }],
    select: { id: true, status: true, referenceBookingId: true },
  });
  return chain.find((r) => isActiveVersion(r))?.id ?? bookingId;
}
