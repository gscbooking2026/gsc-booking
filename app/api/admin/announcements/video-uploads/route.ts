import { ANNOUNCEMENT_VIDEO_TARGET } from "@/lib/storage-images";
import { videoUploadRoute } from "@/lib/core/image-upload-route";

/** A signed URL to upload one announcement video to. */
export const POST = videoUploadRoute(ANNOUNCEMENT_VIDEO_TARGET);
