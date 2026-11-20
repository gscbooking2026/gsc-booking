import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { imagePath, imagePublicUrl, type ImageTarget } from "@/lib/storage-images";

/** A one-time signed URL the browser uploads one image to, straight to
 *  Supabase — the file never passes through this server. The bucket itself
 *  enforces the type and 5 MB limits. */
export async function createImageUpload(target: ImageTarget, contentType: string) {
  const path = imagePath(target, contentType);
  const { data, error } = await createAdminClient().storage.from(target.bucket).createSignedUploadUrl(path);
  if (error || !data) throw new Error(error?.message ?? "Couldn't start the upload.");
  return { path: data.path, token: data.token, publicUrl: imagePublicUrl(target.bucket, data.path) };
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
