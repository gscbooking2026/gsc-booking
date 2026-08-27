import { z } from "zod";
import { map, sumBy, filter, find } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { hhmmToDate, dateToHHMM } from "@/lib/time";
import { PRICING_MODES, RATE_TIERS, defaultRateTierForDate, rateForTier } from "@/lib/core/court-slots";
import type { Prisma } from "@prisma/client";

export const BOOKING_STATUSES = ["pending", "confirmed", "completed", "cancelled", "expired", "failed"] as const;

/** Staff walk-in booking — speed over completeness (per design review, Pass 3):
 * only customer + court/time are required. Payment is not collected here; the
 * booking is recorded unpaid and settled separately. A court slot can support
 * full-court pricing, per-person pricing, or both — which mode this particular
 * booking uses is the staff's explicit choice, not implied by the slot. */
export const walkInBookingInputSchema = z.object({
  courtId: z.string().min(1, "Court is required"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
  hours: z.array(z.string().regex(/^\d{2}:\d{2}$/)).min(1, "Select at least one hour"),
  pricingMode: z.enum(PRICING_MODES),
  rateTier: z.enum(RATE_TIERS).optional(),
  customerId: z.string().min(1, "Select a customer"),
  peopleCount: z.coerce.number().int().positive().default(1),
  internalNote: z.string().trim().max(1000).optional().nullable(),
});

export type WalkInBookingInput = z.infer<typeof walkInBookingInputSchema>;

export class BookingError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Whether the court type is open at this hour — shared by every court of that type. */
function isHourOpen(tx: Prisma.TransactionClient, courtTypeId: bigint, hour: string) {
  return tx.courtSlot.findFirst({
    where: { courtTypeId, isActive: true, status: "open", hour: hhmmToDate(hour) },
  });
}

/**
 * The shared write path for both a customer's Mini App booking and a staff
 * walk-in booking — the exact logic ARCHITECTURE.md calls out as needing to
 * live once (lib/core/bookings.ts), not duplicated per surface. Only auth,
 * validation strictness, and `source` differ between callers.
 */
export async function createWalkInBooking(input: WalkInBookingInput, createdById: bigint) {
  const court = await prisma.court.findUnique({ where: { id: BigInt(input.courtId) }, include: { courtType: true } });
  if (!court) throw new BookingError("Court not found.", 404);
  if (court.status !== "active") throw new BookingError("This court is under maintenance.", 409);

  const date = new Date(`${input.date}T00:00:00.000Z`);

  const pricingMode = input.pricingMode;
  const rateTier = input.rateTier ?? defaultRateTierForDate(date);
  const modeLabel = pricingMode === "per_person" ? "per-person" : "full-court";

  // Each hour carries its own price, so the rate is resolved per slot rather than
  // once for the whole booking — peak and off-peak hours can differ.
  const resolved = await Promise.all(
    map(input.hours, async (hour) => {
      const slot = await isHourOpen(prisma, court.courtTypeId, hour);
      if (!slot) throw new BookingError(`${hour} isn't open for this court type.`, 422);
      const rate = rateForTier(slot, rateTier, pricingMode);
      if (rate == null) throw new BookingError(`${hour} doesn't offer ${modeLabel} pricing.`, 422);
      return { hour, slot, rate };
    }),
  );

  // Individual hours can be taken out of service from the Court Availability grid
  // without the whole court going to `maintenance` status, so that check above
  // doesn't cover them.
  const blocked = await prisma.courtSlotBlock.findFirst({
    where: { courtId: court.id, slotDate: date, hour: { in: map(input.hours, hhmmToDate) } },
  });
  if (blocked) {
    throw new BookingError(`${dateToHHMM(blocked.hour)} is blocked for maintenance.`, 409);
  }

  const perSlotAmount = (rate: Prisma.Decimal) =>
    pricingMode === "per_person" ? Number(rate) * input.peopleCount : Number(rate);
  const subTotal = sumBy(resolved, (r) => perSlotAmount(r.rate));
  const total = subTotal;

  const bookingNo = `WI-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  try {
    return await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: BigInt(input.customerId) } });

      const booking = await tx.booking.create({
        data: {
          no: bookingNo,
          branchId: court.branchId,
          customerId: customer.id,
          courtId: court.id,
          pricingMode,
          rateTier,
          peopleCount: input.peopleCount,
          billedPeople: pricingMode === "per_person" ? input.peopleCount : 1,
          subTotal,
          discountTotal: 0,
          total,
          status: "confirmed",
          internalNote: input.internalNote || null,
          createdBy: createdById,
          bookingSlots: {
            create: map(resolved, ({ hour, slot, rate }) => ({
              courtSlotId: slot.id,
              courtId: court.id,
              slotDate: date,
              hour: hhmmToDate(hour),
              rate,
              amount: perSlotAmount(rate),
            })),
          },
        },
        include: { bookingSlots: true, customer: true, court: { include: { branch: true } } },
      });

      return booking;
    });
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      throw new BookingError("That slot was just taken — pick another.", 409);
    }
    throw e;
  }
}

export function listBookings(filters: { branchId?: bigint; dateFrom?: Date; dateTo?: Date }) {
  return prisma.booking.findMany({
    where: {
      branchId: filters.branchId,
      bookingSlots: filters.dateFrom
        ? { some: { slotDate: { gte: filters.dateFrom, ...(filters.dateTo ? { lte: filters.dateTo } : {}) } } }
        : undefined,
    },
    orderBy: { createdAt: "desc" },
    include: {
      customer: true,
      court: { include: { branch: true } },
      trainer: true,
      bookingSlots: true,
    },
  });
}

export async function getBooking(id: bigint) {
  const booking = await prisma.booking.findUnique({
    where: { id },
    include: {
      customer: true,
      court: { include: { branch: true, courtType: true } },
      trainer: true,
      coupon: true,
      bookingSlots: { orderBy: { hour: "asc" } },
      payments: { include: { paymentMethod: true }, orderBy: { createdAt: "desc" } },
      creditHistoryLogs: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!booking) return null;

  const actorIds = [...new Set(filter([booking.createdBy, booking.updatedBy], (v): v is bigint => v != null))];
  const actors = actorIds.length
    ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })
    : [];
  const actorName = (id: bigint | null) => (id ? find(actors, (a) => a.id === id)?.name ?? null : null);

  return {
    ...booking,
    createdByName: actorName(booking.createdBy),
    updatedByName: actorName(booking.updatedBy),
  };
}

/**
 * Staff/admin override cancellation — per ARCHITECTURE.md this is deliberately
 * *not* auto-refunded ("cancels with no automatic refund... a manual credit
 * adjustment via the ledger is available if the client wants to make an
 * exception"). The ≥2h auto-refund-as-credit path belongs to customer
 * self-service cancellation, which has no surface yet (no Mini App). Refunding
 * automatically here would also violate the walk-in placeholder's
 * always-zero-balance invariant, since most admin cancellations are against it.
 *
 * T12: idempotency — the confirmed→cancelled transition guard means a retried
 * or racing cancel can't run this twice.
 */
export async function cancelBooking(id: bigint, updatedById: bigint) {
  return prisma.$transaction(async (tx) => {
    const result = await tx.booking.updateMany({
      where: { id, status: "confirmed" },
      data: { status: "cancelled", updatedBy: updatedById },
    });
    if (result.count === 0) {
      throw new BookingError("Only a confirmed booking can be cancelled this way.", 409);
    }

    // Free the slot: booking_slots' unique (court_slot_id, slot_date) index is
    // the only double-booking guarantee in this schema, so a cancelled
    // booking must give up its rows or the slot stays blocked forever.
    await tx.bookingSlot.deleteMany({ where: { bookingId: id } });

    return tx.booking.findUniqueOrThrow({
      where: { id },
      include: { customer: true, court: { include: { branch: true } }, bookingSlots: true },
    });
  });
}

function isUniqueConstraintError(e: unknown) {
  return typeof e === "object" && e !== null && "code" in e && (e as { code?: string }).code === "P2002";
}
