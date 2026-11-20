import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { checkImage, type ImageTarget } from "@/lib/storage-images";
import { createImageUpload } from "@/lib/core/image-storage";

const uploadRequestSchema = z.object({
  contentType: z.string().max(255),
  size: z.number().int(),
});

/** `POST` handler that hands out a signed URL to upload one image into
 *  `target` (see image-storage.ts). Re-checks type and size here; the bucket
 *  enforces them again on upload. */
export function imageUploadRoute(target: ImageTarget) {
  return async function POST(req: NextRequest) {
    const { error } = await requireApiPermission("settings.manage");
    if (error) return error;

    const parsed = uploadRequestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    const problem = checkImage(parsed.data);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    try {
      return NextResponse.json(await createImageUpload(target, parsed.data.contentType));
    } catch (e) {
      console.error("Image upload URL failed", target.bucket, e);
      return NextResponse.json({ error: "Couldn't start the upload. Try again." }, { status: 502 });
    }
  };
}
