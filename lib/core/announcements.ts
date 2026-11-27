import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { listPageQueryFields } from "@/lib/core/list-page";
import { removeImages } from "@/lib/core/image-storage";
import { RICH_TEXT_MAX_LENGTH, cleanRichText } from "@/lib/rich-text";
import {
  ANNOUNCEMENT_TARGET,
  ANNOUNCEMENT_VIDEO_TARGET,
  IMAGE_TYPES,
  VIDEO_TYPES,
  imagePathFromUrl,
  imageSchema,
  readStoredImage,
  staleImagePath,
} from "@/lib/storage-images";
import { venueTodayISO } from "@/lib/time";

// Announcements (2026-11-27, was News & Updates): Settings › Announcements
// manages them, Mini App Home shows them. Photos live in the `announcements`
// bucket. See docs/superpowers/specs/2026-11-27-announcements-design.md.

const { bucket } = ANNOUNCEMENT_TARGET;

/** A whole day as the date pickers send it. Checked as a real calendar day —
 *  `2026-02-30` matches the pattern but isn't one. */
const dayISO = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must be YYYY-MM-DD")
  .refine((iso) => {
    const date = new Date(`${iso}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso;
  }, "That isn't a real date");

/** A title with spaces and zero-width spaces taken off both ends — Khmer
 *  keyboards type U+200B for Space, which zod's `trim()` leaves in place. */
const trimmedTitle = z.string().transform((text) => text.replace(/^[\s\u200B]+|[\s\u200B]+$/g, ""));

/** One of our uploads, exactly as the upload route names them:
 *  `images/<id>.<jpg|png|webp>`. A URL that merely starts with the bucket's
 *  address isn't enough — `images/../../…` would climb out of the bucket. */
const UPLOAD_PATH = new RegExp(`^${ANNOUNCEMENT_TARGET.folder}/[\\w-]+\\.(?:${Object.values(IMAGE_TYPES).join("|")})$`);
const isOurImage = (src: string) => UPLOAD_PATH.test(imagePathFromUrl(bucket, src) ?? "");

/** The same for the optional video: `videos/<id>.mp4`. */
const VIDEO_UPLOAD_PATH = new RegExp(
  `^${ANNOUNCEMENT_VIDEO_TARGET.folder}/[\\w-]+\\.(?:${Object.values(VIDEO_TYPES).join("|")})$`,
);
const isOurVideo = (src: string) => VIDEO_UPLOAD_PATH.test(imagePathFromUrl(bucket, src) ?? "");

const description = z.string().max(RICH_TEXT_MAX_LENGTH, "Description is too long").optional().nullable();

export const announcementInputSchema = z
  .object({
    banner: imageSchema(bucket).refine((image) => isOurImage(image.url), "Images must be uploaded here."),
    // Optional (2026-11-27): plays in place of the photo when the customer
    // opens the announcement. The photo is still the Home card.
    video: imageSchema(bucket)
      .refine((video) => isOurVideo(video.url), "Videos must be uploaded here.")
      .optional()
      .nullable(),
    titleEn: trimmedTitle.pipe(z.string().min(1, "English title is required").max(255)),
    // Khmer is optional: a blank falls back to English in the Mini App.
    titleKm: trimmedTitle.pipe(z.string().max(255)).optional().nullable(),
    descriptionEn: description,
    descriptionKm: description,
    validFrom: dayISO.optional().nullable(),
    validTo: dayISO.optional().nullable(),
    // Optional: blanks show after the numbered ones, newest first.
    seqNo: z.number().int("Seq no must be a whole number").min(0, "Seq no can't be negative").nullable().optional(),
    isActive: z.boolean().optional(),
    internalNote: z.string().trim().max(1000).optional().nullable(),
  })
  // Both days are inclusive, so the same day twice is a one-day announcement.
  .refine((input) => !input.validFrom || !input.validTo || input.validTo >= input.validFrom, {
    message: "Valid to can't be before Valid from",
    path: ["validTo"],
  });

type AnnouncementInput = z.infer<typeof announcementInputSchema>;

/** A date column's value for a whole day: UTC midnight of that day. */
function dayToDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

/** The row as saved. Descriptions are cleaned here, on every save — the only
 *  way into the column — which is what lets the Mini App show them as is. */
function toData(input: AnnouncementInput) {
  return {
    banner: input.banner,
    // Prisma writes JSON null for a plain `null`; DbNull is SQL NULL.
    video: input.video ?? Prisma.DbNull,
    titleEn: input.titleEn,
    titleKm: input.titleKm || null,
    descriptionEn: cleanRichText(input.descriptionEn, isOurImage),
    descriptionKm: cleanRichText(input.descriptionKm, isOurImage),
    validFrom: input.validFrom ? dayToDate(input.validFrom) : null,
    validTo: input.validTo ? dayToDate(input.validTo) : null,
    seqNo: input.seqNo ?? null,
    isActive: input.isActive ?? true,
    internalNote: input.internalNote || null,
  };
}

/*
 * Settings › Announcements, paged by the database — see list-page.ts. No
 * search box, so only the sort and the page are sent. Status isn't a sort key:
 * it is worked out from Active and the valid days (lib/announcements.ts).
 */

export const ANNOUNCEMENT_LIST_SORT_KEYS = ["id", "title", "seqNo", "createdAt", "updatedAt"] as const;

export const announcementListQuerySchema = z
  .object({
    ...listPageQueryFields,
    sort: z.enum(ANNOUNCEMENT_LIST_SORT_KEYS).default("id"),
  })
  .omit({ q: true });

export type AnnouncementListQuery = z.infer<typeof announcementListQuerySchema>;

/** Ties fall back to newest id so a page boundary never splits them
 *  unpredictably. Blank Seq no and dates stay last both ways. */
export function announcementListOrderBy(
  sort: AnnouncementListQuery["sort"],
  dir: AnnouncementListQuery["dir"],
): Prisma.AnnouncementOrderByWithRelationInput[] {
  const tieBreak: Prisma.AnnouncementOrderByWithRelationInput = { id: "desc" };
  switch (sort) {
    case "title":
      return [{ titleEn: dir }, tieBreak];
    case "seqNo":
      return [{ seqNo: { sort: dir, nulls: "last" } }, tieBreak];
    case "createdAt":
      return [{ createdAt: { sort: dir, nulls: "last" } }, tieBreak];
    case "updatedAt":
      return [{ updatedAt: { sort: dir, nulls: "last" } }, tieBreak];
    default:
      return [{ id: dir }];
  }
}

/** One page of announcements and how many there are in all. */
export async function listAnnouncementsPage(query: AnnouncementListQuery) {
  const where: Prisma.AnnouncementWhereInput = { deletedAt: null };
  const [total, announcements] = await Promise.all([
    prisma.announcement.count({ where }),
    prisma.announcement.findMany({
      where,
      orderBy: announcementListOrderBy(query.sort, query.dir),
      skip: query.offset,
      take: query.limit,
    }),
  ]);
  return { announcements: await withActorNames(announcements), total };
}

export function listDeletedAnnouncements() {
  return prisma.announcement.findMany({ where: { deletedAt: { not: null } }, orderBy: { deletedAt: "desc" } });
}

/**
 * What a customer may see on `todayISO` (a venue day): active, not deleted,
 * with a banner, and inside its valid days — both inclusive, blank = no limit.
 * The same rule, row by row, is `announcementStatus(...) === "showing"`.
 */
export function visibleAnnouncementsWhere(todayISO: string): Prisma.AnnouncementWhereInput {
  const today = dayToDate(todayISO);
  return {
    deletedAt: null,
    isActive: true,
    banner: { not: Prisma.DbNull },
    AND: [
      { OR: [{ validFrom: null }, { validFrom: { lte: today } }] },
      { OR: [{ validTo: null }, { validTo: { gte: today } }] },
    ],
  };
}

/** Mini App Home's cards, in order: Seq no, blanks last, then newest first. */
export function listVisibleAnnouncements(todayISO: string = venueTodayISO()) {
  return prisma.announcement.findMany({
    where: visibleAnnouncementsWhere(todayISO),
    orderBy: [{ seqNo: { sort: "asc", nulls: "last" } }, { id: "desc" }],
  });
}

export function countAnnouncements() {
  return prisma.announcement.count({ where: { deletedAt: null } });
}

export function createAnnouncement(input: AnnouncementInput, createdBy: bigint) {
  return prisma.announcement.create({ data: { ...toData(input), createdBy } });
}

/** Saves first, then deletes the banner and video files the announcement
 *  stopped using — so a failed save never leaves it pointing at a deleted
 *  file. Photos taken out of a description are left in storage: the same photo
 *  may sit in the other language, or in another announcement. */
export async function updateAnnouncement(id: bigint, input: AnnouncementInput, updatedBy: bigint) {
  const before = await prisma.announcement.findUnique({ where: { id }, select: { banner: true, video: true } });
  const announcement = await prisma.announcement.update({ where: { id }, data: { ...toData(input), updatedBy } });
  const stale = before
    ? [
        staleImagePath(bucket, readStoredImage(before.banner), input.banner),
        staleImagePath(bucket, readStoredImage(before.video), input.video ?? null),
      ].filter((path) => path != null)
    : [];
  if (stale.length > 0) await removeImages(bucket, stale);
  return announcement;
}

/** Soft delete — the files stay so Restore brings the announcement back whole. */
export function deleteAnnouncement(id: bigint) {
  return prisma.announcement.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreAnnouncement(id: bigint) {
  return prisma.announcement.update({ where: { id }, data: { deletedAt: null } });
}
