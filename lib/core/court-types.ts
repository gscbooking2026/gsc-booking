import { z } from "zod";
import { filter, map } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { courtTypeSlotSeedData } from "@/lib/core/court-slots";
import { withActorNames } from "@/lib/core/actors";
import { containsInsensitive, listPageQueryFields, loadInOrder, sortByValue } from "@/lib/core/list-page";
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

/** A type's open hours with their rates — everything the row summary reads. */
const openSlotsInclude = {
  slots: {
    where: { status: "open" },
    select: {
      hour: true,
      weekdayFullCourtRate: true,
      weekdayPerPersonRate: true,
      weekendFullCourtRate: true,
      weekendPerPersonRate: true,
      holidayFullCourtRate: true,
      holidayPerPersonRate: true,
    },
  },
} as const;

const courtTypeRowInclude = {
  _count: { select: { courts: true } },
  ...openSlotsInclude,
} satisfies Prisma.CourtTypeInclude;

type CourtTypeRow = Prisma.CourtTypeGetPayload<{ include: typeof courtTypeRowInclude }>;

/** What the list shows about a type's open hours: how many, their span, and the
 *  rate range per tier. */
function slotSummary(slots: CourtTypeRow["slots"]) {
  // Earliest and latest open hour. Open hours can be split across the day (say
  // mornings and evenings), so this is the outer span, not a promise that every
  // hour between them is open.
  const hours = map(slots, (s) => dateToHHMM(s.hour)).sort();
  return {
    openHours: slots.length,
    availableHours: hours.length > 0 ? { from: hours[0], to: hours[hours.length - 1] } : null,
    weekdayRates: {
      fullCourt: rateRange(map(slots, (s) => s.weekdayFullCourtRate)),
      perPerson: rateRange(map(slots, (s) => s.weekdayPerPersonRate)),
      inherited: false,
    },
    weekendRates: tierRates(slots, "weekend"),
    holidayRates: tierRates(slots, "holiday"),
  };
}

function summarizeCourtTypes(courtTypes: CourtTypeRow[]) {
  const summarized = map(courtTypes, ({ slots, ...ct }) => ({ ...ct, ...slotSummary(slots) }));
  return withActorNames(summarized);
}

/** Every court type, unpaged — the court type picker on Courts. */
export async function listCourtTypes() {
  const courtTypes = await prisma.courtType.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    include: courtTypeRowInclude,
  });
  return summarizeCourtTypes(courtTypes);
}

/*
 * Settings › Court Types, paged by the database (2026-11-02) — see
 * list-page.ts. The list has no status chips (the bar only carries
 * All/Deleted) and no search box; `q` still searches the name so the query
 * reads like the others.
 */

export const COURT_TYPE_LIST_SORT_KEYS = [
  "id",
  "name",
  "availableHours",
  "openHours",
  "weekdayRates",
  "weekendRates",
  // "holidayRates" — the column is hidden for now (2026-10-22).
  "courts",
  "createdAt",
  "updatedAt",
] as const;

/** Summaries of the open slots, not columns — sorted by `pageByComputed`. */
const COMPUTED_SORT_KEYS = ["availableHours", "openHours", "weekdayRates", "weekendRates"] as const;
type ComputedSortKey = (typeof COMPUTED_SORT_KEYS)[number];

export const courtTypeListQuerySchema = z.object({
  ...listPageQueryFields,
  sort: z.enum(COURT_TYPE_LIST_SORT_KEYS).default("id"),
});

export type CourtTypeListQuery = z.infer<typeof courtTypeListQuerySchema>;

export function courtTypeListBaseWhere(q: string): Prisma.CourtTypeWhereInput {
  const where: Prisma.CourtTypeWhereInput = { deletedAt: null };
  if (q) where.name = containsInsensitive(q);
  return where;
}

/** Every key but the slot summaries. The Courts column counts every court row
 *  on the type, deleted ones too, which is what `_count` orders by. Ties fall
 *  back to newest id so a page boundary never splits them unpredictably. */
export function courtTypeListOrderBy(
  sort: Exclude<CourtTypeListQuery["sort"], ComputedSortKey>,
  dir: CourtTypeListQuery["dir"],
): Prisma.CourtTypeOrderByWithRelationInput[] {
  const tieBreak: Prisma.CourtTypeOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "name":
      return [{ name: dir }, tieBreak];
    case "courts":
      return [{ courts: { _count: dir } }, tieBreak];
    case "createdAt":
      return [{ createdAt: { sort: dir, nulls: "last" } }, tieBreak];
    case "updatedAt":
      return [{ updatedAt: { sort: dir, nulls: "last" } }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

function isComputedSort(sort: CourtTypeListQuery["sort"]): sort is ComputedSortKey {
  return (COMPUTED_SORT_KEYS as readonly string[]).includes(sort);
}

/** One page of court types and how many match in all. */
export async function listCourtTypesPage(query: CourtTypeListQuery) {
  const where = courtTypeListBaseWhere(query.q);
  const { sort } = query;

  const [total, overall, courtTypes] = await Promise.all([
    prisma.courtType.count({ where }),
    prisma.courtType.count({ where: { deletedAt: null } }),
    isComputedSort(sort)
      ? pageByComputed(where, sort, query)
      : prisma.courtType.findMany({
          where,
          orderBy: courtTypeListOrderBy(sort, query.dir),
          skip: query.offset,
          take: query.limit,
          include: courtTypeRowInclude,
        }),
  ]);

  return {
    courtTypes: await summarizeCourtTypes(courtTypes),
    total,
    /** Every court type, unfiltered — the "2 of 5" line. */
    overall,
  };
}

/** Rate columns show a range; they sort on its floor (full court, else per
 *  person), which is what "cheapest first" means to whoever clicked. */
function rateFloor(rates: { fullCourt: { min: string } | null; perPerson: { min: string } | null }) {
  const range = rates.fullCourt ?? rates.perPerson;
  return range ? Number(range.min) : null;
}

/** Available Hours, Open Hours and the rate columns are summaries of the open
 *  slots, which Prisma can't order by, so the matching ids are sorted here and
 *  only the page is loaded. */
async function pageByComputed(
  where: Prisma.CourtTypeWhereInput,
  sort: ComputedSortKey,
  query: CourtTypeListQuery,
) {
  const rows = await prisma.courtType.findMany({
    where,
    orderBy: { id: "desc" },
    select: { id: true, ...openSlotsInclude },
  });
  const ordered = sortByValue(
    rows,
    (r) => {
      const summary = slotSummary(r.slots);
      if (sort === "availableHours") return summary.availableHours?.from;
      if (sort === "openHours") return summary.openHours;
      return rateFloor(sort === "weekdayRates" ? summary.weekdayRates : summary.weekendRates);
    },
    query.dir,
  );
  const ids = map(ordered.slice(query.offset, query.offset + query.limit), (r) => r.id);
  return loadInOrder(ids, (page) =>
    prisma.courtType.findMany({ where: { id: { in: page } }, include: courtTypeRowInclude }),
  );
}

type RateSlot = {
  weekdayFullCourtRate: Prisma.Decimal | null;
  weekdayPerPersonRate: Prisma.Decimal | null;
  weekendFullCourtRate: Prisma.Decimal | null;
  weekendPerPersonRate: Prisma.Decimal | null;
  holidayFullCourtRate: Prisma.Decimal | null;
  holidayPerPersonRate: Prisma.Decimal | null;
};

/**
 * Weekend and holiday rates fall back to the weekday rate when left blank (see
 * `rateForTier` in lib/core/court-slots.ts), so the summary has to resolve that
 * fallback — reporting a blank weekend tier as unpriced would misstate what a
 * booking on that day actually costs. `inherited` is true when NO hour sets an
 * explicit rate for the tier, which is what lets the UI say "same as weekday"
 * rather than implying the price was configured separately.
 */
function tierRates(slots: RateSlot[], tier: "weekend" | "holiday") {
  const fullKey = `${tier}FullCourtRate` as const;
  const perKey = `${tier}PerPersonRate` as const;
  const explicit = filter(slots, (s) => s[fullKey] != null || s[perKey] != null);
  return {
    fullCourt: rateRange(map(slots, (s) => s[fullKey] ?? s.weekdayFullCourtRate)),
    perPerson: rateRange(map(slots, (s) => s[perKey] ?? s.weekdayPerPersonRate)),
    inherited: slots.length > 0 && explicit.length === 0,
  };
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
