import { z } from "zod";
import { map } from "lodash-es";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { containsInsensitive, listPageQueryFields, loadInOrder, sortByValue } from "@/lib/core/list-page";
import { dateToHHMM, venueTodayISO } from "@/lib/time";

export const COURT_STATUSES = ["active", "maintenance"] as const;

export const courtInputSchema = z.object({
  branchId: z.string().min(1, "Branch is required"),
  courtTypeId: z.string().min(1, "Court type is required"),
  code: z.string().trim().min(1, "Code is required").max(255),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(COURT_STATUSES),
  isActive: z.boolean().optional(),
  // A court supports exactly one sport. Still stored through the CourtSport join
  // table, which keeps the door open if a court ever needs several again.
  sportId: z.string().min(1, "Sport is required"),
});

type CourtInput = z.infer<typeof courtInputSchema>;

export class CourtError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** A court is open whenever its court type is, so the hours shown on a court row
 *  are the outer span of that type's open slots — same summary as the Court Types
 *  list. Open hours can be split across the day, so this isn't a promise that every
 *  hour in between is open. */
function availableHours(slots: { hour: Date }[]) {
  const hours = map(slots, (s) => dateToHHMM(s.hour)).sort();
  return hours.length > 0 ? { from: hours[0], to: hours[hours.length - 1] } : null;
}

const openSlotsInclude = {
  courtType: { include: { slots: { where: { status: "open" }, select: { hour: true } } } },
} as const;

const courtRowInclude = {
  branch: true,
  ...openSlotsInclude,
  sports: { include: { sport: true } },
} satisfies Prisma.CourtInclude;

type CourtRow = Prisma.CourtGetPayload<{ include: typeof courtRowInclude }>;

function summarizeCourts(courts: CourtRow[]) {
  const summarized = map(courts, ({ courtType: { slots, ...courtType }, ...court }) => ({
    ...court,
    courtType,
    availableHours: availableHours(slots),
  }));
  return withActorNames(summarized);
}

/** Every court, unpaged — the panel editor and the walk-in drawer's picker. */
export async function listCourts() {
  const courts = await prisma.court.findMany({
    where: { deletedAt: null },
    orderBy: [{ branch: { name: "asc" } }, { code: "asc" }],
    include: courtRowInclude,
  });
  return summarizeCourts(courts);
}

/*
 * Settings › Courts, paged by the database (2026-11-02) — see list-page.ts.
 * Search, the status chip, the sort and the chip counts all run here, since a
 * client can only filter or sort the one page it holds.
 */

export const COURT_LIST_SORT_KEYS = [
  "id",
  "code",
  "branch",
  "type",
  "availableHours",
  "sport",
  "status",
  "createdAt",
  "updatedAt",
] as const;

export const courtListQuerySchema = z.object({
  ...listPageQueryFields,
  status: z.enum(["all", "active", "inactive"]).default("all"),
  sort: z.enum(COURT_LIST_SORT_KEYS).default("id"),
});

export type CourtListQuery = z.infer<typeof courtListQuerySchema>;

/** Search over the three fields the list shows as text. Every chip count is
 *  taken over this. */
export function courtListBaseWhere(q: string): Prisma.CourtWhereInput {
  const where: Prisma.CourtWhereInput = { deletedAt: null };
  if (q) {
    const contains = containsInsensitive(q);
    where.OR = [{ code: contains }, { branch: { name: contains } }, { courtType: { name: contains } }];
  }
  return where;
}

/** One chip's condition. An unlisted court (is_active off) is Inactive whatever
 *  its court status — the same rule as the list's Status column. */
export function courtChipWhere(status: CourtListQuery["status"]): Prisma.CourtWhereInput {
  if (status === "active") return { isActive: true, status: "active" };
  if (status === "inactive") return { isActive: false };
  return {};
}

/** Every key but the two `pageByComputed` sorts. Ties fall back to newest id so
 *  a page boundary never splits them unpredictably. */
export function courtListOrderBy(
  sort: Exclude<CourtListQuery["sort"], "availableHours" | "sport">,
  dir: CourtListQuery["dir"],
): Prisma.CourtOrderByWithRelationInput[] {
  const tieBreak: Prisma.CourtOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "code":
      return [{ code: dir }, tieBreak];
    case "branch":
      return [{ branch: { name: dir } }, tieBreak];
    case "type":
      return [{ courtType: { name: dir } }, tieBreak];
    // Listed courts (active, then maintenance) before unlisted ones, ascending.
    case "status":
      return [{ isActive: dir === "asc" ? "desc" : "asc" }, { status: dir }, tieBreak];
    case "createdAt":
      return [{ createdAt: { sort: dir, nulls: "last" } }, tieBreak];
    case "updatedAt":
      return [{ updatedAt: { sort: dir, nulls: "last" } }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

/**
 * One page of courts, how many match in all, and the chip counts.
 *
 * Counts are taken over search only, never the picked chip, so every chip's
 * badge says what clicking it would show.
 */
export async function listCourtsPage(query: CourtListQuery) {
  const base = courtListBaseWhere(query.q);
  const where: Prisma.CourtWhereInput = { AND: [base, courtChipWhere(query.status)] };

  const [total, all, active, inactive, overall, courts] = await Promise.all([
    prisma.court.count({ where }),
    prisma.court.count({ where: base }),
    prisma.court.count({ where: { AND: [base, courtChipWhere("active")] } }),
    prisma.court.count({ where: { AND: [base, courtChipWhere("inactive")] } }),
    prisma.court.count({ where: { deletedAt: null } }),
    query.sort === "availableHours" || query.sort === "sport"
      ? pageByComputed(where, query)
      : prisma.court.findMany({
          where,
          orderBy: courtListOrderBy(query.sort, query.dir),
          skip: query.offset,
          take: query.limit,
          include: courtRowInclude,
        }),
  ]);

  return {
    courts: await summarizeCourts(courts),
    total,
    counts: { all, active, inactive } as Record<string, number>,
    /** Every court, unfiltered — the "2 of 17" line. */
    overall,
  };
}

/** Available Hours and Sport aren't columns: one is the span of the court
 *  type's open slots, the other the court's first sport through `court_sports`.
 *  Prisma can't order by either, so the matching ids are sorted here and only
 *  the page is loaded. */
async function pageByComputed(where: Prisma.CourtWhereInput, query: CourtListQuery) {
  const rows = await prisma.court.findMany({
    where,
    orderBy: { id: "desc" },
    select: {
      id: true,
      ...openSlotsInclude,
      sports: { select: { sport: { select: { name: true } } } },
    },
  });
  const ordered = sortByValue(
    rows,
    (r) => (query.sort === "sport" ? r.sports[0]?.sport.name : availableHours(r.courtType.slots)?.from),
    query.dir,
  );
  const ids = map(ordered.slice(query.offset, query.offset + query.limit), (r) => r.id);
  return loadInOrder(ids, (page) =>
    prisma.court.findMany({ where: { id: { in: page } }, include: courtRowInclude }),
  );
}

export function countCourts() {
  return prisma.court.count({ where: { deletedAt: null } });
}

export function listDeletedCourts() {
  return prisma.court.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    include: { branch: true, courtType: true, sports: { include: { sport: true } } },
  });
}

export async function createCourt(input: CourtInput, createdBy: bigint) {
  const { sportId, ...rest } = input;
  return prisma.court.create({
    data: {
      branchId: BigInt(rest.branchId),
      courtTypeId: BigInt(rest.courtTypeId),
      code: rest.code,
      internalNote: rest.internalNote || null,
      status: rest.status,
      isActive: rest.isActive ?? true,
      createdBy,
      sports: { create: [{ sportId: BigInt(sportId), isActive: true }] },
    },
    include: { branch: true, courtType: true, sports: { include: { sport: true } } },
  });
}

export async function updateCourt(id: bigint, input: CourtInput, updatedBy: bigint) {
  const { sportId, ...rest } = input;
  // Into maintenance only with nothing booked ahead — same rule as delete:
  // bookings would otherwise sit on a court that can't be played.
  const current = await prisma.court.findUnique({ where: { id }, select: { status: true } });
  if (current?.status === "active" && rest.status !== "active") {
    await assertNoUpcomingBookings(id, "put it under maintenance");
  }
  return prisma.$transaction(async (tx) => {
    await tx.courtSport.deleteMany({ where: { courtId: id } });
    return tx.court.update({
      where: { id },
      data: {
        branchId: BigInt(rest.branchId),
        courtTypeId: BigInt(rest.courtTypeId),
        code: rest.code,
        internalNote: rest.internalNote || null,
        status: rest.status,
        isActive: rest.isActive ?? true,
        updatedBy,
        sports: { create: [{ sportId: BigInt(sportId), isActive: true }] },
      },
      include: { branch: true, courtType: true, sports: { include: { sport: true } } },
    });
  });
}

/**
 * Refuses (409) while the court has bookings from today on. Only bookings that
 * hold their hours have slot rows (cancelled/expired/failed ones give them
 * back), so the slots are the count. `action` finishes the sentence: "…before
 * you delete it".
 */
async function assertNoUpcomingBookings(id: bigint, action: string) {
  const upcoming = await prisma.bookingSlot.findMany({
    where: { courtId: id, slotDate: { gte: new Date(`${venueTodayISO()}T00:00:00.000Z`) } },
    distinct: ["bookingId"],
    select: { bookingId: true },
  });
  if (upcoming.length > 0) {
    const n = upcoming.length;
    throw new CourtError(
      `This court has ${n} upcoming booking${n === 1 ? "" : "s"}. Move or cancel ${n === 1 ? "it" : "them"} before you ${action}.`,
      409,
    );
  }
}

/** Soft delete. A deleted court is gone from Live Courts, so it must not take
 *  upcoming bookings with it. */
export async function deleteCourt(id: bigint) {
  await assertNoUpcomingBookings(id, "delete it");
  return prisma.court.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreCourt(id: bigint) {
  return prisma.court.update({ where: { id }, data: { deletedAt: null } });
}
