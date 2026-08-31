import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { newsBannerInputSchema, createNewsBanner, listNewsBanners, listDeletedNewsBanners } from "@/lib/core/news";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const deleted = req.nextUrl.searchParams.get("deleted") === "true";
  const newsBanners = await (deleted ? listDeletedNewsBanners() : listNewsBanners());
  return NextResponse.json({ newsBanners });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = newsBannerInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const newsBanner = await createNewsBanner(parsed.data, BigInt(session.userId));
  return NextResponse.json({ newsBanner }, { status: 201 });
}
