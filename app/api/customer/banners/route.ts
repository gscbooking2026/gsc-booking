import { NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { listLiveHomeBanners } from "@/lib/core/home-banners";
import { readStoredImage } from "@/lib/storage-images";

/** The photos Home's hero rotates (Settings › Banners): active, in order.
 *  Only the URL goes out — nothing else on the row is the customer's business. */
export async function GET() {
  const { error } = await requireCustomer();
  if (error) return error;

  const rows = await listLiveHomeBanners();
  const banners = rows.flatMap((row) => {
    const image = readStoredImage(row.image);
    return image ? [{ id: row.id.toString(), url: image.url }] : [];
  });
  return NextResponse.json({ banners });
}
