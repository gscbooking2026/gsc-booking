import { map, filter, flatMap, sumBy, sortBy } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { dateToHHMM } from "@/lib/time";
import { defaultRateTierForDate, rateForTier, type RateTier } from "@/lib/core/court-slots";

export type LiveCourtsFilters = {
  branchId?: bigint;
  courtTypeId?: bigint;
  gameId?: bigint;
};

/**
 * Polling snapshot for the admin Live Courts grid (T13) — replaces the
 * dropped SSE/WebSocket plan per ARCHITECTURE.md ("polling is sufficient for
 * a single venue's booking volume"). Scoped to one date across every active
 * court, narrowed by any of branch / court type / game.
 */
export async function getLiveCourtsSnapshot(
  date: Date,
  filters: LiveCourtsFilters = {},
  rateTierOverride?: RateTier,
) {
  const { branchId, courtTypeId, gameId } = filters;
  // Holiday is a manual per-booking staff choice, not derivable from the calendar —
  // callers that need holiday pricing (the walk-in drawer) pass it explicitly;
  // otherwise the board shows the weekday/weekend rate for this date.
  const rateTier = rateTierOverride ?? defaultRateTierForDate(date);

  // A court supports exactly one game, stored through the CourtGame join table
  // (see lib/core/courts.ts) — so the game filter matches on `some`, and the
  // snapshot reports the first active link as *the* game.
  const [courts, filterOptions] = await Promise.all([
    prisma.court.findMany({
      where: {
        isActive: true,
        branchId,
        courtTypeId,
        ...(gameId ? { games: { some: { gameId, isActive: true } } } : {}),
      },
      include: { branch: true, courtType: true, games: { where: { isActive: true }, include: { game: true } } },
      orderBy: [{ branch: { name: "asc" } }, { code: "asc" }],
    }),
    getLiveCourtsFilterOptions(),
  ]);

  const courtIds = map(courts, (c) => c.id);
  const courtTypeIds = [...new Set(map(courts, (c) => c.courtTypeId))];

  const [slots, bookingSlots, slotBlocks] = await Promise.all([
    prisma.courtSlot.findMany({
      where: { courtTypeId: { in: courtTypeIds }, isActive: true, status: "open" },
    }),
    prisma.bookingSlot.findMany({
      where: { courtId: { in: courtIds }, slotDate: date },
      include: { booking: { include: { customer: true } } },
    }),
    prisma.courtSlotBlock.findMany({
      where: { courtId: { in: courtIds }, slotDate: date },
    }),
  ]);

  const slotsByType = new Map<string, typeof slots>();
  for (const slot of slots) {
    const key = slot.courtTypeId.toString();
    if (!slotsByType.has(key)) slotsByType.set(key, []);
    slotsByType.get(key)!.push(slot);
  }

  const bookingByCourtHour = new Map<string, (typeof bookingSlots)[number]>();
  for (const bs of bookingSlots) {
    if (bs.booking.status === "cancelled") continue;
    bookingByCourtHour.set(`${bs.courtId}:${dateToHHMM(bs.hour)}`, bs);
  }

  const blockByCourtHour = new Map<string, (typeof slotBlocks)[number]>();
  for (const block of slotBlocks) {
    blockByCourtHour.set(`${block.courtId}:${dateToHHMM(block.hour)}`, block);
  }

  const courtSnapshots = map(courts, (court) => {
    const typeSlots = slotsByType.get(court.courtTypeId.toString()) ?? [];
    const hours = sortBy(
      map(typeSlots, (slot) => {
        const hour = dateToHHMM(slot.hour);
        const booked = bookingByCourtHour.get(`${court.id}:${hour}`);
        const blocked = blockByCourtHour.get(`${court.id}:${hour}`);
        return {
          hour,
          fullCourtRate: rateForTier(slot, rateTier, "full_court")?.toString() ?? null,
          perPersonRate: rateForTier(slot, rateTier, "per_person")?.toString() ?? null,
          booking: booked
            ? { id: booked.booking.id.toString(), no: booked.booking.no, customerName: booked.booking.customer.name }
            : null,
          block: blocked ? { id: blocked.id.toString(), reason: blocked.reason } : null,
        };
      }),
      "hour",
    );

    return {
      id: court.id.toString(),
      code: court.code,
      status: court.status,
      branch: { id: court.branch.id.toString(), name: court.branch.name },
      courtType: { id: court.courtType.id.toString(), name: court.courtType.name },
      game: court.games[0] ? { id: court.games[0].game.id.toString(), name: court.games[0].game.name } : null,
      hours,
    };
  });

  // Derived from the rendered board rather than the raw rows, so the counters can
  // never disagree with what staff are looking at: a slot is available only if the
  // court is in service and the hour is neither booked nor blocked for maintenance.
  const allHours = flatMap(courtSnapshots, (c) => map(c.hours, (h) => ({ ...h, courtStatus: c.status })));
  const totalSlotsToday = allHours.length;
  const bookedSlotsToday = filter(allHours, (h) => h.booking != null).length;
  const blockedSlotsToday = filter(allHours, (h) => h.booking == null && h.block != null).length;
  const availableSlotsToday = filter(
    allHours,
    (h) => h.courtStatus === "active" && h.booking == null && h.block == null,
  ).length;
  const revenueToday = sumBy(
    filter(bookingSlots, (bs) => bs.booking.status === "confirmed" || bs.booking.status === "completed"),
    (bs) => Number(bs.amount),
  );

  return {
    courts: courtSnapshots,
    filterOptions,
    summary: {
      totalSlotsToday,
      bookedSlotsToday,
      blockedSlotsToday,
      availableSlotsToday,
      utilizationRate: totalSlotsToday > 0 ? bookedSlotsToday / totalSlotsToday : 0,
      revenueToday,
    },
  };
}

/**
 * The court type / game choices for the board's filter bar. Deliberately taken
 * from every active court rather than from the filtered snapshot, so narrowing
 * the board never removes the option you would need to widen it again.
 */
async function getLiveCourtsFilterOptions() {
  const courts = await prisma.court.findMany({
    where: { isActive: true },
    select: {
      courtType: { select: { id: true, name: true } },
      games: { where: { isActive: true }, select: { game: { select: { id: true, name: true } } } },
    },
  });

  const courtTypes = new Map<string, { id: string; name: string }>();
  const games = new Map<string, { id: string; name: string }>();
  for (const court of courts) {
    courtTypes.set(court.courtType.id.toString(), {
      id: court.courtType.id.toString(),
      name: court.courtType.name,
    });
    for (const { game } of court.games) {
      games.set(game.id.toString(), { id: game.id.toString(), name: game.name });
    }
  }

  return {
    courtTypes: sortBy([...courtTypes.values()], "name"),
    games: sortBy([...games.values()], "name"),
  };
}
