import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BRANCH_BANNER_TARGET, imageSchema, readStoredImage, staleImagePath } from "@/lib/storage-images";
import { removeImages } from "@/lib/core/image-storage";
import { hhmmToDate } from "@/lib/time";
import { withActorNames } from "@/lib/core/actors";
import { containsInsensitive, listPageQueryFields } from "@/lib/core/list-page";

export const branchInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  address: z.string().trim().max(255).optional().nullable(),
  openHour: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM"),
  closeHour: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM"),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  // A numeric chat id (groups are negative, e.g. -1001234567890) or a public
  // @channel username — the two forms the Bot API accepts as chat_id.
  bookingUpdateChatId: z
    .string()
    .trim()
    .regex(/^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/, "Use a chat ID like -1001234567890 or @channelname")
    .optional()
    .nullable()
    .or(z.literal("")),
  isActive: z.boolean().optional(),
  // Offer add-ons at this branch (2026-11-21). Left out = keep as is.
  addOnsEnabled: z.boolean().optional(),
  // Optional: a request that leaves it out keeps the banner; null removes it.
  banner: imageSchema(BRANCH_BANNER_TARGET.bucket).nullable().optional(),
});

type BranchInput = z.infer<typeof branchInputSchema>;

function toData(input: BranchInput) {
  return {
    name: input.name,
    address: input.address ?? null,
    openHour: hhmmToDate(input.openHour),
    closeHour: hhmmToDate(input.closeHour),
    internalNote: input.internalNote || null,
    bookingUpdateChatId: input.bookingUpdateChatId || null,
    isActive: input.isActive ?? true,
    ...(input.addOnsEnabled !== undefined ? { addOnsEnabled: input.addOnsEnabled } : {}),
    // Prisma writes JSON null for a plain `null`; DbNull is SQL NULL.
    ...(input.banner !== undefined ? { banner: input.banner ?? Prisma.DbNull } : {}),
  };
}

/** The Courts column counts every court row on the branch, deleted ones too —
 *  the same count the delete dialog checks. */
const branchRowInclude = { _count: { select: { courts: true } } } satisfies Prisma.BranchInclude;

/** Every branch, unpaged — the branch pickers elsewhere (Courts, Coupons, Live
 *  Courts, the walk-in drawer…). */
export async function listBranches() {
  const branches = await prisma.branch.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    include: branchRowInclude,
  });
  return withActorNames(branches);
}

/*
 * Settings › Branches, paged by the database (2026-11-02) — see list-page.ts.
 * The list has no status chips (the bar only carries All/Deleted) and no search
 * box; `q` still searches name and address so the query reads like the others.
 */

export const BRANCH_LIST_SORT_KEYS = [
  "id",
  "name",
  "address",
  "openHour",
  "courts",
  "createdAt",
  "updatedAt",
] as const;

export const branchListQuerySchema = z.object({
  ...listPageQueryFields,
  sort: z.enum(BRANCH_LIST_SORT_KEYS).default("id"),
});

export type BranchListQuery = z.infer<typeof branchListQuerySchema>;

export function branchListBaseWhere(q: string): Prisma.BranchWhereInput {
  const where: Prisma.BranchWhereInput = { deletedAt: null };
  if (q) {
    const contains = containsInsensitive(q);
    where.OR = [{ name: contains }, { address: contains }];
  }
  return where;
}

/** Every key is a column or the courts count, so the database sorts them all.
 *  Ties fall back to newest id so a page boundary never splits them
 *  unpredictably. */
export function branchListOrderBy(
  sort: BranchListQuery["sort"],
  dir: BranchListQuery["dir"],
): Prisma.BranchOrderByWithRelationInput[] {
  const tieBreak: Prisma.BranchOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "name":
      return [{ name: dir }, tieBreak];
    // No address goes last both ways, as the browser sort had it.
    case "address":
      return [{ address: { sort: dir, nulls: "last" } }, tieBreak];
    // A time-of-day column, so it sorts as the "HH:MM" the browser compared.
    case "openHour":
      return [{ openHour: dir }, tieBreak];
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

/** One page of branches and how many match in all. */
export async function listBranchesPage(query: BranchListQuery) {
  const where = branchListBaseWhere(query.q);

  const [total, overall, branches] = await Promise.all([
    prisma.branch.count({ where }),
    prisma.branch.count({ where: { deletedAt: null } }),
    prisma.branch.findMany({
      where,
      orderBy: branchListOrderBy(query.sort, query.dir),
      skip: query.offset,
      take: query.limit,
      include: branchRowInclude,
    }),
  ]);

  return {
    branches: await withActorNames(branches),
    total,
    /** Every branch, unfiltered — the "2 of 5" line. */
    overall,
  };
}

export function countBranches() {
  return prisma.branch.count({ where: { deletedAt: null } });
}

export function listDeletedBranches() {
  return prisma.branch.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    include: { _count: { select: { courts: true } } },
  });
}

export function createBranch(input: BranchInput, createdBy: bigint) {
  return prisma.branch.create({ data: { ...toData(input), createdBy } });
}

/** Saves first, then deletes the banner file the branch stopped using — so a
 *  failed save never leaves the branch pointing at a deleted file. */
export async function updateBranch(id: bigint, input: BranchInput, updatedBy: bigint) {
  const before = await prisma.branch.findUnique({ where: { id }, select: { banner: true } });
  const branch = await prisma.branch.update({ where: { id }, data: { ...toData(input), updatedBy } });
  const { bucket } = BRANCH_BANNER_TARGET;
  const stale = before ? staleImagePath(bucket, readStoredImage(before.banner), input.banner) : null;
  if (stale) await removeImages(bucket, [stale]);
  return branch;
}

export function deleteBranch(id: bigint) {
  return prisma.branch.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreBranch(id: bigint) {
  return prisma.branch.update({ where: { id }, data: { deletedAt: null } });
}
