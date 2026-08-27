import { z } from "zod";
import { filter, map } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { courtTypeSlotSeedData } from "@/lib/core/court-slots";
import { withActorNames } from "@/lib/core/actors";
import { dateToHHMM } from "@/lib/time";
import type { Prisma } from "@prisma/client";

// Pricing lives on each hourly CourtSlot, not here — see lib/core/court-slots.ts
// for the rate tiers and `rateForTier`.

export const courtTypeInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
});

type CourtTypeInput = z.infer<typeof courtTypeInputSchema>;

function toData(input: CourtTypeInput) {
  return {
    name: input.name,
    internalNote: input.internalNote || null,
    isActive: input.isActive ?? true,
  };
}

/** Rates vary per hour now, so the list view shows the spread across a type's open
 *  hours rather than one number. Returns null when no open hour offers that mode. */
function rateRange(values: (Prisma.Decimal | null)[]) {
  const set = filter(values, (v): v is Prisma.Decimal => v != null).map(Number);
  if (set.length === 0) return null;
  return { min: Math.min(...set).toFixed(2), max: Math.max(...set).toFixed(2) };
}

export async function listCourtTypes() {
  const courtTypes = await prisma.courtType.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    include: {
      _count: { select: { courts: true } },
      slots: {
        where: { status: "open" },
        select: { hour: true, weekdayFullCourtRate: true, weekdayPerPersonRate: true },
      },
    },
  });

  const summarized = map(courtTypes, ({ slots, ...ct }) => {
    // Earliest and latest open hour. Open hours can be split across the day (say
    // mornings and evenings), so this is the outer span, not a promise that every
    // hour between them is open.
    const hours = map(slots, (s) => dateToHHMM(s.hour)).sort();
    return {
      ...ct,
      openHours: slots.length,
      availableHours: hours.length > 0 ? { from: hours[0], to: hours[hours.length - 1] } : null,
      weekdayFullCourtRate: rateRange(map(slots, (s) => s.weekdayFullCourtRate)),
      weekdayPerPersonRate: rateRange(map(slots, (s) => s.weekdayPerPersonRate)),
    };
  });

  return withActorNames(summarized);
}

export function countCourtTypes() {
  return prisma.courtType.count({ where: { deletedAt: null } });
}

export function listDeletedCourtTypes() {
  return prisma.courtType.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    include: { _count: { select: { courts: true } } },
  });
}

export function createCourtType(input: CourtTypeInput, createdBy: bigint) {
  return prisma.$transaction(async (tx) => {
    const courtType = await tx.courtType.create({ data: { ...toData(input), createdBy } });
    await tx.courtSlot.createMany({ data: courtTypeSlotSeedData(courtType.id) });
    return courtType;
  });
}

export function updateCourtType(id: bigint, input: CourtTypeInput, updatedBy: bigint) {
  return prisma.courtType.update({ where: { id }, data: { ...toData(input), updatedBy } });
}

export function deleteCourtType(id: bigint) {
  return prisma.courtType.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreCourtType(id: bigint) {
  return prisma.courtType.update({ where: { id }, data: { deletedAt: null } });
}
