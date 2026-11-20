import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { HOME_BANNER_TARGET, imageSchema, readStoredImage, staleImagePath } from "@/lib/storage-images";
import { removeImages } from "@/lib/core/image-storage";

// Home banners (2026-11-20): photos the Mini App Home hero rotates.
// Settings › Banners manages them; files live in the `banners` bucket.

export const homeBannerInputSchema = z.object({
  image: imageSchema(HOME_BANNER_TARGET.bucket),
  // Optional: blank banners show after the numbered ones, oldest first.
  seqNo: z.number().int("Seq no must be a whole number").min(0, "Seq no can't be negative").nullable().optional(),
  isActive: z.boolean().optional(),
});

type HomeBannerInput = z.infer<typeof homeBannerInputSchema>;

function toData(input: HomeBannerInput) {
  return {
    image: input.image,
    seqNo: input.seqNo ?? null,
    isActive: input.isActive ?? true,
  };
}

const displayOrder = [{ seqNo: { sort: "asc" as const, nulls: "last" as const } }, { id: "asc" as const }];

/** Every banner (Settings › Banners), in the order Home shows them. */
export async function listHomeBanners() {
  const banners = await prisma.homeBanner.findMany({ where: { deletedAt: null }, orderBy: displayOrder });
  return withActorNames(banners);
}

export function listDeletedHomeBanners() {
  return prisma.homeBanner.findMany({ where: { deletedAt: { not: null } }, orderBy: { deletedAt: "desc" } });
}

/** What the Mini App Home hero rotates: active, not deleted, in order. */
export function listLiveHomeBanners() {
  return prisma.homeBanner.findMany({ where: { deletedAt: null, isActive: true }, orderBy: displayOrder });
}

export function countHomeBanners() {
  return prisma.homeBanner.count({ where: { deletedAt: null } });
}

export function createHomeBanner(input: HomeBannerInput, createdBy: bigint) {
  return prisma.homeBanner.create({ data: { ...toData(input), createdBy } });
}

/** Saves first, then deletes the image file the banner stopped using — so a
 *  failed save never leaves the banner pointing at a deleted file. */
export async function updateHomeBanner(id: bigint, input: HomeBannerInput, updatedBy: bigint) {
  const before = await prisma.homeBanner.findUnique({ where: { id }, select: { image: true } });
  const banner = await prisma.homeBanner.update({ where: { id }, data: { ...toData(input), updatedBy } });
  const { bucket } = HOME_BANNER_TARGET;
  const stale = before ? staleImagePath(bucket, readStoredImage(before.image), input.image) : null;
  if (stale) await removeImages(bucket, [stale]);
  return banner;
}

/** Soft delete — the file stays so Restore brings the banner back whole. */
export function deleteHomeBanner(id: bigint) {
  return prisma.homeBanner.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreHomeBanner(id: bigint) {
  return prisma.homeBanner.update({ where: { id }, data: { deletedAt: null } });
}
