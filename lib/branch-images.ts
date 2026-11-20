import { z } from "zod";

// Branch banner (2026-11-20, ported from the 2026-10-14 work). Shared by the
// admin drawer (client), the API routes and the Mini App, so it imports
// nothing server-only. Files live in the public Supabase Storage bucket
// `branches`; branches.banner keeps only { name, url }.

export const BRANCH_IMAGE_BUCKET = "branches";
export const BRANCH_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Allowed content types → the extension the stored file gets. */
export const BRANCH_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export type BranchImage = { name: string; url: string };

/** Why a file can't be uploaded, or null when it can. The bucket enforces the
 *  same limits; this is what lets the drawer say so before uploading. */
export function checkBranchImage(file: { contentType: string; size: number }): string | null {
  if (!(file.contentType in BRANCH_IMAGE_TYPES)) return "Use a JPG, PNG or WebP image.";
  if (file.size <= 0) return "That file is empty.";
  if (file.size > BRANCH_IMAGE_MAX_BYTES) return "Images must be 5 MB or smaller.";
  return null;
}

/** `banner/<random-id>.<ext>` — random so the same picture uploaded twice
 *  never shares a file, and so a new branch needs no id yet. */
export function branchImagePath(contentType: string, id: string = crypto.randomUUID()): string {
  return `banner/${id}.${BRANCH_IMAGE_TYPES[contentType]}`;
}

function branchImageUrlPrefix(): string {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  return `${base}/storage/v1/object/public/${BRANCH_IMAGE_BUCKET}/`;
}

export function branchImagePublicUrl(path: string): string {
  return `${branchImageUrlPrefix()}${path}`;
}

/** The bucket path behind one of our public URLs; null for any other URL, so
 *  nothing outside the bucket is ever deleted. */
export function branchImagePathFromUrl(url: string): string | null {
  const prefix = branchImageUrlPrefix();
  return url.startsWith(prefix) && url.length > prefix.length ? url.slice(prefix.length) : null;
}

/** What a request may save: a name, and a URL inside our bucket. */
export const branchImageSchema = z.object({
  name: z.string().trim().min(1).max(255),
  url: z
    .string()
    .max(2000)
    .refine((url) => branchImagePathFromUrl(url) != null, "Images must be uploaded here."),
});

// Reading what's stored: shape only — a malformed row reads as "no banner"
// rather than crashing the page.
const storedImageSchema = z.object({ name: z.string(), url: z.string() });

export function readBranchBanner(value: unknown): BranchImage | null {
  const parsed = storedImageSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The bucket path of the old banner when a save removes or replaces it;
 *  null when the banner is unchanged or left out of the request. */
export function staleBannerPath(
  before: BranchImage | null,
  after: BranchImage | null | undefined,
): string | null {
  if (after === undefined || !before || after?.url === before.url) return null;
  return branchImagePathFromUrl(before.url);
}
