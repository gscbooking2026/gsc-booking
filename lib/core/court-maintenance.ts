import { z } from "zod";
import { map } from "lodash-es";
import { prisma } from "@/lib/prisma";

export const MAINTENANCE_POLICIES = ["block_new_only", "flag_for_review", "cancel"] as const;

export const createMaintenanceInputSchema = z
  .object({
    courtId: z.string().min(1, "Court is required"),
    reason: z.string().trim().min(1, "Reason is required").max(255),
    startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
    endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().nullable(),
    existingBookingsPolicy: z.enum(MAINTENANCE_POLICIES),
    internalNote: z.string().trim().max(1000).optional().nullable(),
  })
  .refine((v) => !v.endsAt || v.endsAt >= v.startsAt, {
    message: "End date can't be before the start date",
    path: ["endsAt"],
  });

function toUtcDate(dateStr: string) {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

async function findAffectedBookings(courtId: bigint, startsAt: Date, endsAt: Date | null) {
  const bookingSlots = await prisma.bookingSlot.findMany({
    where: {
      courtId,
      slotDate: { gte: startsAt, ...(endsAt ? { lte: endsAt } : {}) },
      booking: { status: { in: ["pending", "confirmed"] } },
    },
    select: { bookingId: true },
    distinct: ["bookingId"],
  });
  return map(bookingSlots, (bs) => bs.bookingId);
}

/** Preview count for the drawer, before the window is actually created. */
export async function countAffectedBookings(courtId: bigint, startsAt: Date, endsAt: Date | null) {
  const ids = await findAffectedBookings(courtId, startsAt, endsAt);
  return ids.length;
}

export function countOpenMaintenanceWindows() {
  return prisma.courtMaintenance.count({ where: { resolvedAt: null } });
}

export function listMaintenanceWindows() {
  return prisma.courtMaintenance.findMany({
    orderBy: { startsAt: "desc" },
    include: { court: { select: { id: true, code: true, branch: { select: { name: true } } } } },
  });
}

export async function createMaintenanceWindow(
  input: z.infer<typeof createMaintenanceInputSchema>,
  createdById: bigint,
) {
  const courtId = BigInt(input.courtId);
  const startsAt = toUtcDate(input.startsAt);
  const endsAt = input.endsAt ? toUtcDate(input.endsAt) : null;

  await prisma.court.findUniqueOrThrow({ where: { id: courtId } });

  const affectedBookingIds = await findAffectedBookings(courtId, startsAt, endsAt);

  return prisma.$transaction(async (tx) => {
    const window = await tx.courtMaintenance.create({
      data: {
        courtId,
        reason: input.reason,
        startsAt,
        endsAt,
        existingBookingsPolicy: input.existingBookingsPolicy,
        internalNote: input.internalNote || null,
        createdBy: createdById,
      },
    });

    await tx.court.update({ where: { id: courtId }, data: { status: "maintenance", updatedBy: createdById } });

    if (input.existingBookingsPolicy === "cancel" && affectedBookingIds.length > 0) {
      await tx.booking.updateMany({
        where: { id: { in: affectedBookingIds } },
        data: { status: "cancelled", updatedBy: createdById },
      });
      await tx.bookingSlot.deleteMany({ where: { bookingId: { in: affectedBookingIds } } });
    } else if (input.existingBookingsPolicy === "flag_for_review" && affectedBookingIds.length > 0) {
      const bookings = await tx.booking.findMany({
        where: { id: { in: affectedBookingIds } },
        select: { id: true, internalNote: true },
      });
      const flag = `⚠ Flagged for review — court under maintenance: ${input.reason}`;
      for (const b of bookings) {
        await tx.booking.update({
          where: { id: b.id },
          data: { internalNote: b.internalNote ? `${b.internalNote}\n${flag}` : flag, updatedBy: createdById },
        });
      }
    }

    return { window, affectedBookingsCount: affectedBookingIds.length };
  });
}

export async function endMaintenanceWindow(id: bigint, updatedById: bigint) {
  const window = await prisma.courtMaintenance.findUniqueOrThrow({ where: { id } });

  return prisma.$transaction(async (tx) => {
    const resolved = await tx.courtMaintenance.update({
      where: { id },
      data: { resolvedAt: new Date(), updatedBy: updatedById },
    });

    const stillBlocking = await tx.courtMaintenance.count({
      where: { courtId: window.courtId, id: { not: id }, resolvedAt: null },
    });
    if (stillBlocking === 0) {
      await tx.court.update({ where: { id: window.courtId }, data: { status: "active", updatedBy: updatedById } });
    }

    return resolved;
  });
}

/** True while `endsAt` (or forever, if open-ended) hasn't passed and it hasn't been ended early. */
export function isMaintenanceWindowActive(window: { endsAt: Date | null; resolvedAt: Date | null }) {
  if (window.resolvedAt) return false;
  if (!window.endsAt) return true;
  return window.endsAt.getTime() >= toUtcDate(new Date().toISOString().slice(0, 10)).getTime();
}
