import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  createHomeBanner,
  homeBannerInputSchema,
  listDeletedHomeBanners,
  listHomeBanners,
} from "@/lib/core/home-banners";

/** Settings › Banners — a short list, so unpaged; `?deleted=true` feeds the
 *  Deleted chip's restore panel. */
export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const deleted = req.nextUrl.searchParams.get("deleted") === "true";
  const homeBanners = await (deleted ? listDeletedHomeBanners() : listHomeBanners());
  return NextResponse.json({ homeBanners });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = homeBannerInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const homeBanner = await createHomeBanner(parsed.data, BigInt(session.userId));
  return NextResponse.json({ homeBanner }, { status: 201 });
}
