import { z } from "zod";

// Images in public Supabase Storage buckets (2026-11-20): branch banners and
// Home banners. Shared by admin forms (client), API routes and the Mini App,
// so it imports nothing server-only. Rows keep only { name, url }.

/** Where one kind of image lives: a public bucket and a folder inside it. */
export type ImageTarget = { bucket: string; folder: string };

export const BRANCH_BANNER_TARGET = { bucket: "branches", folder: "banner" } as const satisfies ImageTarget;
export const HOME_BANNER_TARGET = { bucket: "banners", folder: "home" } as const satisfies ImageTarget;
/** Announcement banners and the photos inside their descriptions. */
export const ANNOUNCEMENT_TARGET = { bucket: "announcements", folder: "images" } as const satisfies ImageTarget;

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Allowed content types → the extension the stored file gets. */
export const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** An announcement's optional video (2026-11-27) — same bucket as its photos,
 *  its own folder. */
export const ANNOUNCEMENT_VIDEO_TARGET = { bucket: "announcements", folder: "videos" } as const satisfies ImageTarget;

export const VIDEO_MAX_BYTES = 30 * 1024 * 1024;
/** MP4 only: it plays inside Telegram on both iPhone and Android. An iPhone's
 *  own .MOV often doesn't play on Android, and nothing here converts video. */
export const VIDEO_TYPES: Record<string, string> = { "video/mp4": "mp4" };

export type StoredImage = { name: string; url: string };

/** Why a file can't be uploaded, or null when it can. The buckets enforce the
 *  same limits; this is what lets the form say so before uploading. */
export function checkImage(file: { contentType: string; size: number }): string | null {
  if (!(file.contentType in IMAGE_TYPES)) return "Use a JPG, PNG or WebP image.";
  if (file.size <= 0) return "That file is empty.";
  if (file.size > IMAGE_MAX_BYTES) return "Images must be 5 MB or smaller.";
  return null;
}

/** The same check for a video. */
export function checkVideo(file: { contentType: string; size: number }): string | null {
  if (!(file.contentType in VIDEO_TYPES)) return "Use an MP4 video.";
  if (file.size <= 0) return "That file is empty.";
  if (file.size > VIDEO_MAX_BYTES) return "Videos must be 30 MB or smaller.";
  return null;
}

/** `<folder>/<random-id>.<ext>` — random so the same picture uploaded twice
 *  never shares a file, and so a new record needs no id yet. */
export function imagePath(target: ImageTarget, contentType: string, id: string = crypto.randomUUID()): string {
  return `${target.folder}/${id}.${IMAGE_TYPES[contentType]}`;
}

export function videoPath(target: ImageTarget, contentType: string, id: string = crypto.randomUUID()): string {
  return `${target.folder}/${id}.${VIDEO_TYPES[contentType]}`;
}

function imageUrlPrefix(bucket: string): string {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  return `${base}/storage/v1/object/public/${bucket}/`;
}

export function imagePublicUrl(bucket: string, path: string): string {
  return `${imageUrlPrefix(bucket)}${path}`;
}

/** The bucket path behind one of our public URLs; null for any other URL, so
 *  nothing outside the bucket is ever deleted. */
export function imagePathFromUrl(bucket: string, url: string): string | null {
  const prefix = imageUrlPrefix(bucket);
  return url.startsWith(prefix) && url.length > prefix.length ? url.slice(prefix.length) : null;
}

/** What a request may save: a name, and a URL inside `bucket`. */
export function imageSchema(bucket: string) {
  return z.object({
    name: z.string().trim().min(1).max(255),
    url: z
      .string()
      .max(2000)
      .refine((url) => imagePathFromUrl(bucket, url) != null, "Images must be uploaded here."),
  });
}

// Reading what's stored: shape only — a malformed row reads as "no image"
// rather than crashing the page.
const storedImageSchema = z.object({ name: z.string(), url: z.string() });

export function readStoredImage(value: unknown): StoredImage | null {
  const parsed = storedImageSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The bucket path of the old image when a save removes or replaces it;
 *  null when the image is unchanged or left out of the request. */
export function staleImagePath(
  bucket: string,
  before: StoredImage | null,
  after: StoredImage | null | undefined,
): string | null {
  if (after === undefined || !before || after?.url === before.url) return null;
  return imagePathFromUrl(bucket, before.url);
}
