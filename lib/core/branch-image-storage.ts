import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { BRANCH_IMAGE_BUCKET, branchImagePath, branchImagePublicUrl } from "@/lib/branch-images";

/** A one-time signed URL the browser uploads one banner to, straight to
 *  Supabase — the file never passes through this server. The bucket itself
 *  enforces the type and 5 MB limits. */
export async function createBranchImageUpload(contentType: string) {
  const path = branchImagePath(contentType);
  const { data, error } = await createAdminClient()
    .storage.from(BRANCH_IMAGE_BUCKET)
    .createSignedUploadUrl(path);
  if (error || !data) throw new Error(error?.message ?? "Couldn't start the upload.");
  return { path: data.path, token: data.token, publicUrl: branchImagePublicUrl(data.path) };
}

/** Deletes files a branch no longer uses. Never throws: a file left behind is
 *  harmless, a branch save failing because of one is not. */
export async function removeBranchImages(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  try {
    const { error } = await createAdminClient().storage.from(BRANCH_IMAGE_BUCKET).remove(paths);
    if (error) console.error("Failed to remove branch images", paths, error.message);
  } catch (e) {
    console.error("Failed to remove branch images", paths, e);
  }
}
