import { BRANCH_BANNER_TARGET } from "@/lib/storage-images";
import { imageUploadRoute } from "@/lib/core/image-upload-route";

/** A signed URL to upload one branch banner to. */
export const POST = imageUploadRoute(BRANCH_BANNER_TARGET);
