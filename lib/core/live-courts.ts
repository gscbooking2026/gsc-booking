import { map, filter, flatMap, sumBy, sortBy } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { dateToHHMM } from "@/lib/time";
import { defaultRateTierForDate, rateForTier, type RateTier } from "@/lib/core/court-slots";

/** The reservation unit — every board cell is 1 or 2 of these. */
const HALF_HOUR_MINUTES = 30;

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

  // Bookings/blocks are keyed by their exact half-hour mark — both tables already
  // carry arbitrary "HH:MM" values (no schema change needed for half-hour rows), so
  // this lookup works unchanged whether a row lands on the hour or the half hour.
  const bookingByCourtHalfHour = new Map<string, (typeof bookingSlots)[number]>();
  for (const bs of bookingSlots) {
    if (bs.booking.status === "cancelled") continue;
    bookingByCourtHalfHour.set(`${bs.courtId}:${dateToHHMM(bs.hour)}`, bs);
  }

  const blockByCourtHalfHour = new Map<string, (typeof slotBlocks)[number]>();
  for (const block of slotBlocks) {
    blockByCourtHalfHour.set(`${block.courtId}:${dateToHHMM(block.hour)}`, block);
  }

  const courtSnapshots = map(courts, (court) => {
    const typeSlots = slotsByType.get(court.courtTypeId.toString()) ?? [];

    // CourtSlot stays hourly (one rate row per clock hour), but every reservation
    // unit is now 30 minutes — two half-hour bookings can split one hour between
    // different customers, and a session can start on the half hour. This always
    // returns the raw half-hour breakdown (up to 48/day) rather than merging
    // same-status halves back into one 60-minute entry: a booking picker needs
    // every valid start mark even when the whole hour happens to be open right
    // now, so that collapsing is left to the admin board's own display layer
    // (see `mergeAdjacentCells` in the Live Courts client), which is the only
    // consumer that wants fewer, denser cells rather than every start option.
    const hours = sortBy(
      flatMap(typeSlots, (slot) => {
        const baseHour = dateToHHMM(slot.hour);
        const fullCourtRate = rateForTier(slot, rateTier, "full_court");
        const perPersonRate = rateForTier(slot, rateTier, "per_person");
        const halfRate = (rate: typeof fullCourtRate) => (rate == null ? null : (Number(rate) / 2).toString());

        return map([`${baseHour.slice(0, 2)}:00`, `${baseHour.slice(0, 2)}:30`], (hour) => {
          const booked = bookingByCourtHalfHour.get(`${court.id}:${hour}`);
          const blocked = blockByCourtHalfHour.get(`${court.id}:${hour}`);
          return {
            hour,
            durationMinutes: 30 as const,
            fullCourtRate: halfRate(fullCourtRate),
            perPersonRate: halfRate(perPersonRate),
            booking: booked
              ? { id: booked.booking.id.toString(), no: booked.booking.no, customerName: booked.booking.customer.name }
              : null,
            block: blocked ? { id: blocked.id.toString(), reason: blocked.reason } : null,
          };
        });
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
  // court is in service and the half-hour is neither booked nor blocked for
  // maintenance. Weighted by durationMinutes so a merged 60-minute cell still
  // counts as two half-hour units — the totals reflect actual half-hour capacity
  // regardless of how many hours happen to be split for display right now.
  const allCells = flatMap(courtSnapshots, (c) => map(c.hours, (h) => ({ ...h, courtStatus: c.status })));
  const weight = (h: { durationMinutes: 30 | 60 }) => h.durationMinutes / HALF_HOUR_MINUTES;
  const totalSlotsToday = sumBy(allCells, weight);
  const bookedSlotsToday = sumBy(
    filter(allCells, (h) => h.booking != null),
    weight,
  );
  const blockedSlotsToday = sumBy(
    filter(allCells, (h) => h.booking == null && h.block != null),
    weight,
  );
  const availableSlotsToday = sumBy(
    filter(allCells, (h) => h.courtStatus === "active" && h.booking == null && h.block == null),
    weight,
  );
  const revenueToday = sumBy(
    filter(bookingSlots, (bs) => bs.booking.status === "confirmed" || bs.booking.status === "completed"),
    (bs) => Number(bs.amount),
  );

  // Booking Feed rail data: one entry per booking rather than per half-hour
  // slot, since a single reservation can span several of `bookingSlots`' rows.
  // The client derives both feed panes from this one list — "New Bookings"
  // sorts it by `createdAt`, "Upcoming" filters out anything already started
  // and groups the rest by `startHour` — the same split `mergeAdjacentCells`/
  // `isPastHour` already draw between raw data and board display, kept in the
  // client for the same reason.
  const courtById = new Map(map(courts, (c) => [c.id.toString(), c]));
  const bookingGroups = new Map<string, { booking: (typeof bookingSlots)[number]["booking"]; courtId: bigint; hours: string[] }>();
  for (const bs of bookingSlots) {
    if (bs.booking.status === "cancelled") continue;
    const key = bs.booking.id.toString();
    const hour = dateToHHMM(bs.hour);
    const existing = bookingGroups.get(key);
    if (existing) existing.hours.push(hour);
    else bookingGroups.set(key, { booking: bs.booking, courtId: bs.courtId, hours: [hour] });
  }
  const feedBookings = sortBy(
    map([...bookingGroups.values()], ({ booking, courtId, hours }) => {
      const court = courtById.get(courtId.toString());
      const sortedHours = sortBy(hours);
      return {
        id: booking.id.toString(),
        no: booking.no,
        customerName: booking.customer.name,
        courtCode: court?.code ?? "",
        branchName: court?.branch.name ?? "",
        startHour: sortedHours[0],
        durationMinutes: sortedHours.length * HALF_HOUR_MINUTES,
        createdAt: booking.createdAt ? booking.createdAt.toISOString() : null,
        status: booking.status,
        // Nothing stores booking channel directly — `createdBy` is only ever
        // set on the staff/walk-in write path (`createWalkInBooking`'s admin
        // caller); the customer-facing Mini App flow always leaves it null.
        source: booking.createdBy == null ? ("mini_app" as const) : ("walk_in" as const),
        total: booking.total.toString(),
      };
    }),
    "startHour",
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
    feed: { bookings: feedBookings },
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
