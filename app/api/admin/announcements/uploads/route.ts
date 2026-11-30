import { ANNOUNCEMENT_TARGET } from "@/lib/storage-images";
import { imageUploadRoute } from "@/lib/core/image-upload-route";

/** A signed URL to upload one announcement photo to — the banner, or a photo
 *  inside the description. */
export const POST = imageUploadRoute(ANNOUNCEMENT_TARGET);
