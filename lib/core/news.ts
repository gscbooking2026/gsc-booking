import { z } from "zod";
import { map } from "lodash-es";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { listPageQueryFields, loadInOrder, sortByValue } from "@/lib/core/list-page";

export const COLOR_STYLES = ["plain", "green", "amber", "dark"] as const;

export const newsBannerInputSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(255),
  body: z.string().trim().max(5000).optional().nullable(),
  branchId: z.string().optional().nullable(), // null = all branches
  colorStyle: z.enum(COLOR_STYLES).optional().nullable(),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  isLive: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

type NewsBannerInput = z.infer<typeof newsBannerInputSchema>;

function toData(input: NewsBannerInput) {
  return {
    title: input.title,
    body: input.body ?? null,
    branchId: input.branchId ? BigInt(input.branchId) : null,
    colorStyle: input.colorStyle ?? null,
    internalNote: input.internalNote || null,
    isLive: input.isLive ?? true,
    isActive: input.isActive ?? true,
  };
}

const newsRowInclude = { branch: true } satisfies Prisma.NewsBannerInclude;

/** Every banner, unpaged and newest first. */
export async function listNewsBanners() {
  const newsBanners = await prisma.newsBanner.findMany({
    where: { deletedAt: null },
    orderBy: { createdAt: "desc" },
    include: newsRowInclude,
  });
  return withActorNames(newsBanners);
}

/*
 * Settings › News, paged by the database (2026-11-02) — see list-page.ts. The
 * list has no status chips and no search box, so only the sort and the page
 * are sent.
 */

export const NEWS_LIST_SORT_KEYS = ["id", "title", "branch", "status", "createdAt", "updatedAt"] as const;

export const newsListQuerySchema = z
  .object({
    ...listPageQueryFields,
    sort: z.enum(NEWS_LIST_SORT_KEYS).default("id"),
  })
  .omit({ q: true });

export type NewsListQuery = z.infer<typeof newsListQuerySchema>;

/** Every key but Branch, which `pageByBranch` sorts. Status is `is_live` —
 *  Draft before Live ascending, as the column reads. Ties fall back to newest
 *  id so a page boundary never splits them unpredictably. */
export function newsListOrderBy(
  sort: Exclude<NewsListQuery["sort"], "branch">,
  dir: NewsListQuery["dir"],
): Prisma.NewsBannerOrderByWithRelationInput[] {
  const tieBreak: Prisma.NewsBannerOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "title":
      return [{ title: dir }, tieBreak];
    case "status":
      return [{ isLive: dir }, tieBreak];
    case "createdAt":
      return [{ createdAt: { sort: dir, nulls: "last" } }, tieBreak];
    case "updatedAt":
      return [{ updatedAt: { sort: dir, nulls: "last" } }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

/** One page of banners and how many there are in all. */
export async function listNewsBannersPage(query: NewsListQuery) {
  const where: Prisma.NewsBannerWhereInput = { deletedAt: null };
  const [total, newsBanners] = await Promise.all([
    prisma.newsBanner.count({ where }),
    query.sort === "branch"
      ? pageByBranch(where, query)
      : prisma.newsBanner.findMany({
          where,
          orderBy: newsListOrderBy(query.sort, query.dir),
          skip: query.offset,
          take: query.limit,
          include: newsRowInclude,
        }),
  ]);
  return { newsBanners: await withActorNames(newsBanners), total };
}

/** A banner for every branch has no branch row, and those sink last in both
 *  directions as the browser sort had them — Prisma can't put a missing
 *  relation last both ways, so the matching ids are sorted here and only the
 *  page is loaded. */
async function pageByBranch(where: Prisma.NewsBannerWhereInput, query: NewsListQuery) {
  const rows = await prisma.newsBanner.findMany({
    where,
    orderBy: { id: "desc" },
    select: { id: true, branch: { select: { name: true } } },
  });
  const ordered = sortByValue(rows, (r) => r.branch?.name, query.dir);
  const ids = map(ordered.slice(query.offset, query.offset + query.limit), (r) => r.id);
  return loadInOrder(ids, (page) =>
    prisma.newsBanner.findMany({ where: { id: { in: page } }, include: newsRowInclude }),
  );
}

/** What the Mini App home screen shows: live, active, not soft-deleted, newest
 *  first. The admin list above is deliberately unfiltered — staff need to see
 *  drafts and paused banners; customers only ever see published ones. */
export function listLiveNewsBanners() {
  return prisma.newsBanner.findMany({
    where: { deletedAt: null, isActive: true, isLive: true },
    orderBy: { createdAt: "desc" },
  });
}

export function countNewsBanners() {
  return prisma.newsBanner.count({ where: { deletedAt: null } });
}

export function listDeletedNewsBanners() {
  return prisma.newsBanner.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    include: { branch: true },
  });
}

export function createNewsBanner(input: NewsBannerInput, createdBy: bigint) {
  return prisma.newsBanner.create({ data: { ...toData(input), createdBy } });
}

export function updateNewsBanner(id: bigint, input: NewsBannerInput, updatedBy: bigint) {
  return prisma.newsBanner.update({ where: { id }, data: { ...toData(input), updatedBy } });
}

export function deleteNewsBanner(id: bigint) {
  return prisma.newsBanner.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreNewsBanner(id: bigint) {
  return prisma.newsBanner.update({ where: { id }, data: { deletedAt: null } });
}
