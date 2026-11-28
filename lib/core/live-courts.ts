import { map, filter, flatMap, sumBy, sortBy } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { dateToHHMM } from "@/lib/time";
import { defaultRateTierForDate, rateForTier, type RateTier } from "@/lib/core/court-slots";
import { expireStaleBookingHolds } from "@/lib/core/payments";
import { roundToCents } from "@/lib/core/money";

/** The reservation unit — every board cell is 1 or 2 of these. */
const HALF_HOUR_MINUTES = 30;

export type LiveCourtsFilters = {
  branchId?: bigint;
  courtTypeId?: bigint;
  sportId?: bigint;
};

/**
 * Polling snapshot for the admin Live Courts grid (T13) — replaces the
 * dropped SSE/WebSocket plan per ARCHITECTURE.md ("polling is sufficient for
 * a single venue's booking volume"). Scoped to one date across every active
 * court, narrowed by any of branch / court type / sport.
 */
export async function getLiveCourtsSnapshot(
  date: Date,
  filters: LiveCourtsFilters = {},
  rateTierOverride?: RateTier,
) {
  const { branchId, courtTypeId, sportId } = filters;

  // I2: opportunistic sweep. Both the admin Live Courts board and the Mini
  // App's own availability read (/api/customer/availability, which calls
  // this function) previously never called expireStaleBookingHolds at all —
  // only POST /api/customer/bookings did. A lapsed hold's BookingSlot rows
  // stayed present until some unrelated customer happened to create a
  // booking, so a stale hold kept showing an hour as unavailable to
  // customers AND blocked a staff walk-in with "That slot was just taken" —
  // at a quiet venue, potentially until the next morning. Every read through
  // this shared function now sweeps first. A failure here must never block
  // the read: the unique index on booking_slots is still the real guard
  // against double-booking, and the sweep runs again on the next read either
  // way.
  try {
    await expireStaleBookingHolds();
  } catch (e) {
    console.error("[live-courts] expireStaleBookingHolds failed opportunistically", e);
  }

  // Holiday is a manual per-booking staff choice, not derivable from the calendar —
  // callers that need holiday pricing (the walk-in drawer) pass it explicitly;
  // otherwise the board shows the weekday/weekend rate for this date.
  const rateTier = rateTierOverride ?? defaultRateTierForDate(date);

  // A court supports exactly one sport, stored through the CourtSport join table
  // (see lib/core/courts.ts) — so the sport filter matches on `some`, and the
  // snapshot reports the first active link as *the* sport.
  const [courts, filterOptions] = await Promise.all([
    prisma.court.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        branchId,
        courtTypeId,
        ...(sportId ? { sports: { some: { sportId, isActive: true } } } : {}),
      },
      include: { branch: true, courtType: true, sports: { where: { isActive: true }, include: { sport: true } } },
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
              ? {
                  id: booked.booking.id.toString(),
                  no: booked.booking.no,
                  customerName: booked.booking.customer.name,
                  status: booked.booking.status,
                }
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
      sport: court.sports[0] ? { id: court.sports[0].sport.id.toString(), name: court.sports[0].sport.name } : null,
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
  // Revenue is everything the customer actually pays — court and add-ons, after
  // any promo — not the slots' list price (user decision, 2026-11-28). Add-ons
  // belong to no slot, so each slot carries its share of the whole booking.total
  // by its part of the court price (bookingAmount = the sum of the booking's
  // slot amounts). Summed over a booking's slots that is exactly booking.total,
  // and it stays correct when a filter shows only part of the board.
  // Sharing by subTotal, as before add-ons existed, left the add-ons out.
  const revenueToday = roundToCents(
    sumBy(
      filter(bookingSlots, (bs) => bs.booking.status === "paid" || bs.booking.status === "completed"),
      (bs) => {
        // A row saved before the court amount existed has 0 there; it has no
        // add-ons either, so its subTotal is the court price.
        const courtAmount = Number(bs.booking.bookingAmount) || Number(bs.booking.subTotal);
        return courtAmount > 0 ? (Number(bs.amount) * Number(bs.booking.total)) / courtAmount : 0;
      },
    ),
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
 * The court type / sport choices for the board's filter bar. Deliberately taken
 * from every active court rather than from the filtered snapshot, so narrowing
 * the board never removes the option you would need to widen it again.
 */
async function getLiveCourtsFilterOptions() {
  const courts = await prisma.court.findMany({
    where: { isActive: true, deletedAt: null },
    select: {
      courtType: { select: { id: true, name: true } },
      sports: { where: { isActive: true }, select: { sport: { select: { id: true, name: true } } } },
    },
  });

  const courtTypes = new Map<string, { id: string; name: string }>();
  const sports = new Map<string, { id: string; name: string }>();
  for (const court of courts) {
    courtTypes.set(court.courtType.id.toString(), {
      id: court.courtType.id.toString(),
      name: court.courtType.name,
    });
    for (const { sport } of court.sports) {
      sports.set(sport.id.toString(), { id: sport.id.toString(), name: sport.name });
    }
  }

  return {
    courtTypes: sortBy([...courtTypes.values()], "name"),
    sports: sortBy([...sports.values()], "name"),
  };
}
