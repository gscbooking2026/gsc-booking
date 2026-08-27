import { z } from "zod";
import { map } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { hhmmToDate, dateToHHMM } from "@/lib/time";
import type { Prisma } from "@prisma/client";

export const SLOT_STATUSES = ["open", "closed"] as const;
export const PRICING_MODES = ["full_court", "per_person"] as const;
export const RATE_TIERS = ["weekday", "weekend", "holiday"] as const;

export type PricingMode = (typeof PRICING_MODES)[number];
export type RateTier = (typeof RATE_TIERS)[number];

const HOURS_24 = Array.from({ length: 24 }, (_, h) => `${h.toString().padStart(2, "0")}:00`);

/** The 24 hourly slot rows every court type is seeded with on creation. Unpriced —
 *  a rate is required only once an hour is actually opened. */
export function courtTypeSlotSeedData(courtTypeId: bigint) {
  return map(HOURS_24, (hour) => ({
    courtTypeId,
    hour: hhmmToDate(hour),
    status: "closed" as const,
    isActive: true,
  }));
}

const rateField = z.coerce.number().positive("Rate must be greater than 0").optional().nullable();

export const courtSlotUpdateSchema = z.object({
  id: z.string().min(1),
  status: z.enum(SLOT_STATUSES),
  weekdayFullCourtRate: rateField,
  weekdayPerPersonRate: rateField,
  weekendFullCourtRate: rateField,
  weekendPerPersonRate: rateField,
  holidayFullCourtRate: rateField,
  holidayPerPersonRate: rateField,
});

export const bulkUpdateCourtTypeSlotsSchema = z.object({
  slots: z.array(courtSlotUpdateSchema).min(1),
});

type CourtSlotUpdateInput = z.infer<typeof courtSlotUpdateSchema>;

export type RatedSlot = {
  weekdayFullCourtRate: Prisma.Decimal | null;
  weekdayPerPersonRate: Prisma.Decimal | null;
  weekendFullCourtRate: Prisma.Decimal | null;
  weekendPerPersonRate: Prisma.Decimal | null;
  holidayFullCourtRate: Prisma.Decimal | null;
  holidayPerPersonRate: Prisma.Decimal | null;
};

/** Saturday/Sunday count as "weekend"; everything else is "weekday". Holiday is
 * never inferred from the date — it's a manual per-booking staff choice. */
export function defaultRateTierForDate(date: Date): RateTier {
  const day = date.getUTCDay();
  return day === 0 || day === 6 ? "weekend" : "weekday";
}

/** The hour's rate for a tier, falling back to its weekday rate when the tier itself
 *  has none set. Returns null when this hour doesn't offer that pricing mode at all. */
export function rateForTier(slot: RatedSlot, tier: RateTier, mode: PricingMode) {
  const field = mode === "per_person" ? "PerPersonRate" : "FullCourtRate";
  const tierRate = slot[`${tier}${field}`];
  if (tierRate != null || tier === "weekday") return tierRate;
  return slot[`weekday${field}`];
}

export function listCourtTypeSlots(courtTypeId: bigint) {
  return prisma.courtSlot.findMany({ where: { courtTypeId }, orderBy: { hour: "asc" } });
}

function toRateData(s: CourtSlotUpdateInput) {
  // A closed hour keeps no pricing — clearing it avoids stale rates silently taking
  // effect if the hour is reopened later.
  if (s.status === "closed") {
    return {
      weekdayFullCourtRate: null,
      weekdayPerPersonRate: null,
      weekendFullCourtRate: null,
      weekendPerPersonRate: null,
      holidayFullCourtRate: null,
      holidayPerPersonRate: null,
    };
  }
  return {
    weekdayFullCourtRate: s.weekdayFullCourtRate ?? null,
    weekdayPerPersonRate: s.weekdayPerPersonRate ?? null,
    weekendFullCourtRate: s.weekendFullCourtRate ?? null,
    weekendPerPersonRate: s.weekendPerPersonRate ?? null,
    holidayFullCourtRate: s.holidayFullCourtRate ?? null,
    holidayPerPersonRate: s.holidayPerPersonRate ?? null,
  };
}

export async function updateCourtTypeSlots(courtTypeId: bigint, slots: CourtSlotUpdateInput[]) {
  // An open hour with no weekday rate can never be booked (rateForTier returns null
  // for both modes), so reject it here rather than letting it fail at booking time.
  const unpriced = slots.filter(
    (s) => s.status === "open" && s.weekdayFullCourtRate == null && s.weekdayPerPersonRate == null,
  );
  if (unpriced.length > 0) {
    const existing = await prisma.courtSlot.findMany({
      where: { id: { in: map(unpriced, (s) => BigInt(s.id)) }, courtTypeId },
      select: { id: true, hour: true },
    });
    const hours = map(existing, (e) => dateToHHMM(e.hour)).sort();
    throw new Error(
      `Set a weekday full-court or per-person rate for every open hour — missing for ${hours.join(", ")}.`,
    );
  }

  return prisma.$transaction(
    map(slots, (s) =>
      prisma.courtSlot.updateMany({
        where: { id: BigInt(s.id), courtTypeId },
        data: { status: s.status, ...toRateData(s) },
      }),
    ),
  );
}
