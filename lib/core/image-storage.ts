import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { imagePath, imagePublicUrl, videoPath, type ImageTarget } from "@/lib/storage-images";

async function createUpload(bucket: string, path: string) {
  const { data, error } = await createAdminClient().storage.from(bucket).createSignedUploadUrl(path);
  if (error || !data) throw new Error(error?.message ?? "Couldn't start the upload.");
  return { path: data.path, token: data.token, publicUrl: imagePublicUrl(bucket, data.path) };
}

/** A one-time signed URL the browser uploads one image to, straight to
 *  Supabase — the file never passes through this server. The bucket itself
 *  enforces the type and size limits (5 MB, except `announcements`, whose
 *  limit is the video's 30 MB — there the upload route holds photos to 5). */
export function createImageUpload(target: ImageTarget, contentType: string) {
  return createUpload(target.bucket, imagePath(target, contentType));
}

/** The same for one video. */
export function createVideoUpload(target: ImageTarget, contentType: string) {
  return createUpload(target.bucket, videoPath(target, contentType));
}

/** Deletes files a record no longer uses. Never throws: a file left behind is
 *  harmless, a save failing because of one is not. */
export async function removeImages(bucket: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  try {
    const { error } = await createAdminClient().storage.from(bucket).remove(paths);
    if (error) console.error("Failed to remove images", bucket, paths, error.message);
  } catch (e) {
    console.error("Failed to remove images", bucket, paths, e);
  }
}
