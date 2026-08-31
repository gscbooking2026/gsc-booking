import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";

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

export async function listNewsBanners() {
  const newsBanners = await prisma.newsBanner.findMany({
    where: { deletedAt: null },
    orderBy: { createdAt: "desc" },
    include: { branch: true },
  });
  return withActorNames(newsBanners);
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
