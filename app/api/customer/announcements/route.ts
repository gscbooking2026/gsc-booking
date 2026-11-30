import { NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { listVisibleAnnouncements } from "@/lib/core/announcements";
import { readStoredImage } from "@/lib/storage-images";

/** Home's announcement cards (Settings › Announcements): what a customer may
 *  see today, in order. Both languages go out and the Mini App picks, so
 *  switching language needs no reload. Projected rather than returned whole:
 *  `internalNote` is staff-only. */
export async function GET() {
  const { error } = await requireCustomer();
  if (error) return error;

  const rows = await listVisibleAnnouncements();
  const announcements = rows.flatMap((row) => {
    const banner = readStoredImage(row.banner);
    return banner
      ? [
          {
            id: row.id.toString(),
            bannerUrl: banner.url,
            videoUrl: readStoredImage(row.video)?.url ?? null,
            title: { en: row.titleEn, km: row.titleKm },
            description: { en: row.descriptionEn, km: row.descriptionKm },
          },
        ]
      : [];
  });
  return NextResponse.json({ announcements });
}
