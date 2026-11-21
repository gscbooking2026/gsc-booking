import { ADD_ON_IMAGE_TARGET } from "@/lib/core/add-on-rules";
import { imageUploadRoute } from "@/lib/core/image-upload-route";

/** A signed URL to upload one add-on image to. */
export const POST = imageUploadRoute(ADD_ON_IMAGE_TARGET);
