import { z } from "zod";
import { fromPairs, map } from "lodash-es";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ACTIVE_BOOKING_WHERE } from "@/lib/core/booking-versions";
import { venueTodayISO, venueWallClockToInstant } from "@/lib/time";

/**
 * The admin Bookings list, paged by the database (2026-10-13). It used to load
 * every booking and filter, sort and page in the browser; once paging moved
 * here, search, the status chips, the sort and the chip counts had to come
 * with it — a client can only filter or sort the one page it holds.
 *
 * `listBookings` in bookings.ts stays as it was for Live Courts, which wants
 * one day's bookings unpaged.
 */

export const BOOKING_LIST_SORT_KEYS = [
  "id",
  "no",
  "customer",
  "court",
  "slot",
  "total",
  "status",
] as const;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const bookingListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
  /** A booking status, "today" (booked for today), or "all". */
  status: z.string().trim().max(32).default("all"),
  q: z.string().trim().max(100).default(""),
  /** A branch (`branches.id`). */
  branchId: z.string().regex(/^\d{1,19}$/).optional(),
  /** A sport (`sports.id`): bookings on courts that host it. */
  sportId: z.string().regex(/^\d{1,19}$/).optional(),
  /** Created-date range, venue-local days, both inclusive. */
  createdFrom: z.string().regex(ISO_DATE).optional(),
  createdTo: z.string().regex(ISO_DATE).optional(),
  sort: z.enum(BOOKING_LIST_SORT_KEYS).default("id"),
  dir: z.enum(["asc", "desc"]).default("desc"),
});

export type BookingListQuery = z.infer<typeof bookingListQuerySchema>;

function nextDayISO(dateISO: string): string {
  const d = new Date(`${dateISO}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** The bookings staff see: only the active version of each (not a replaced
 *  row, nor a change still being paid for), and never a failed one — its
 *  payment never came, so there is nothing to do with it (2026-12-16). */
export const LISTED_BOOKING_WHERE: Prisma.BookingWhereInput = {
  AND: [ACTIVE_BOOKING_WHERE, { status: { not: "failed" } }],
};

/** Search, branch, sport and created range: what every chip count is taken
 *  over. */
export function bookingListBaseWhere(
  query: Pick<
    BookingListQuery,
    "q" | "branchId" | "sportId" | "createdFrom" | "createdTo"
  >,
): Prisma.BookingWhereInput {
  const where: Prisma.BookingWhereInput = { AND: [LISTED_BOOKING_WHERE] };

  if (query.branchId) where.branchId = BigInt(query.branchId);

  // Sport is the court's (court_sports), not the booking's: a court can host
  // more than one, and a booking is on whichever court it took.
  if (query.sportId) {
    where.court = {
      sports: { some: { sportId: BigInt(query.sportId), isActive: true } },
    };
  }

  // `createdAt` is an instant; a picked day means that day in Phnom Penh,
  // from its midnight up to (not including) the next one.
  if (query.createdFrom || query.createdTo) {
    where.createdAt = {
      ...(query.createdFrom
        ? { gte: venueWallClockToInstant(query.createdFrom, "00:00") }
        : {}),
      ...(query.createdTo
        ? { lt: venueWallClockToInstant(nextDayISO(query.createdTo), "00:00") }
        : {}),
    };
  }

  // The same four fields the list searched in the browser.
  if (query.q) {
    const contains = { contains: query.q, mode: "insensitive" as const };
    where.OR = [
      { no: contains },
      { customer: { name: contains } },
      { court: { code: contains } },
      { court: { branch: { name: contains } } },
    ];
  }

  return where;
}

/** One chip's condition. "Today" filters on the slot date, not the status — a
 *  booking made last week for tonight is what staff look for. */
export function bookingChipWhere(
  status: string,
  todayISO: string,
): Prisma.BookingWhereInput {
  if (status === "all") return {};
  if (status === "today") {
    return {
      bookingSlots: { some: { slotDate: new Date(`${todayISO}T00:00:00.000Z`) } },
    };
  }
  return { status };
}

/** Every key but "slot", which `listBookingsPage` sorts separately. Ties fall
 *  back to newest id so a page boundary never splits them unpredictably. */
export function bookingListOrderBy(
  sort: Exclude<BookingListQuery["sort"], "slot">,
  dir: BookingListQuery["dir"],
): Prisma.BookingOrderByWithRelationInput[] {
  const tieBreak: Prisma.BookingOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "no":
      // One still being paid for has no number yet: last either way.
      return [{ no: { sort: dir, nulls: "last" } }, tieBreak];
    case "customer":
      return [{ customer: { name: dir } }, tieBreak];
    case "court":
      return [{ court: { branch: { name: dir } } }, { court: { code: dir } }, tieBreak];
    case "total":
      return [{ total: dir }, tieBreak];
    case "status":
      return [{ status: dir }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

const listInclude = {
  customer: true,
  court: { include: { branch: true } },
  bookingSlots: { orderBy: { hour: "asc" } },
} satisfies Prisma.BookingInclude;

/**
 * One page of bookings, how many match in all, and the chip counts.
 *
 * Counts are taken over search + date range only, never the picked chip, so
 * every chip's badge says what clicking it would show.
 */
export async function listBookingsPage(query: BookingListQuery, now = new Date()) {
  const todayISO = venueTodayISO(now);
  const base = bookingListBaseWhere(query);
  const where: Prisma.BookingWhereInput = {
    AND: [base, bookingChipWhere(query.status, todayISO)],
  };

  const [total, byStatus, todayCount, overall, branches, sports, bookings] =
    await Promise.all([
    prisma.booking.count({ where }),
    prisma.booking.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
    prisma.booking.count({
      where: { AND: [base, bookingChipWhere("today", todayISO)] },
    }),
    prisma.booking.count({ where: LISTED_BOOKING_WHERE }),
    // The Branch and Sport filters' options. Sent here rather than read from
    // /api/admin/branches and /sports, which need settings.manage — booking
    // staff may not have it.
    prisma.branch.findMany({
      where: { isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.sport.findMany({
      where: { isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    query.sort === "slot"
      ? pageBySlot(where, query)
      : prisma.booking.findMany({
          where,
          orderBy: bookingListOrderBy(query.sort, query.dir),
          skip: query.offset,
          take: query.limit,
          include: listInclude,
        }),
  ]);

  const statusCounts = fromPairs(map(byStatus, (g) => [g.status, g._count._all]));
  const all = byStatus.reduce((sum, g) => sum + g._count._all, 0);

  return {
    bookings,
    total,
    /** Keyed by status, plus "all" and "today". */
    counts: { ...statusCounts, all, today: todayCount } as Record<string, number>,
    /** Every booking, unfiltered — the "12 of 340" line. */
    overall,
    branches,
    sports,
  };
}

/**
 * Date / Time sorts on a booking's first slot, which lives in `booking_slots`
 * — Prisma can't order bookings by a relation's minimum, so the page of ids
 * is taken from a group-by over the slots, then the bookings are loaded and
 * put back in that order.
 *
 * A cancelled booking has given its slots back and has none at all. Those go
 * after every dated booking in both directions (newest first), as an empty
 * cell did when this list sorted in the browser — a group-by over slots alone
 * would silently drop them and leave the last pages blank.
 */
async function pageBySlot(where: Prisma.BookingWhereInput, query: BookingListQuery) {
  const dated = await prisma.booking.count({
    where: { AND: [where, { bookingSlots: { some: {} } }] },
  });

  const groups =
    query.offset < dated
      ? await prisma.bookingSlot.groupBy({
          by: ["bookingId"],
          where: { booking: where },
          _min: { slotDate: true, hour: true },
          orderBy: [
            { _min: { slotDate: query.dir } },
            { _min: { hour: query.dir } },
            { bookingId: "desc" },
          ],
          skip: query.offset,
          take: query.limit,
        })
      : [];
  const ids = map(groups, (g) => g.bookingId);

  const datedRows = ids.length
    ? await prisma.booking.findMany({
        where: { id: { in: ids } },
        include: listInclude,
      })
    : [];
  const byId = new Map(map(datedRows, (r) => [r.id, r]));
  const page = ids.flatMap((id) => byId.get(id) ?? []);

  const room = query.limit - page.length;
  if (room <= 0) return page;
  const undated = await prisma.booking.findMany({
    where: { AND: [where, { bookingSlots: { none: {} } }] },
    orderBy: { id: "desc" },
    skip: Math.max(0, query.offset - dated),
    take: room,
    include: listInclude,
  });
  return [...page, ...undated];
}
