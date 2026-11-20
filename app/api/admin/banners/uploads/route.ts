import { HOME_BANNER_TARGET } from "@/lib/storage-images";
import { imageUploadRoute } from "@/lib/core/image-upload-route";

/** A signed URL to upload one Home banner image to. */
export const POST = imageUploadRoute(HOME_BANNER_TARGET);
