import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  newsBannerInputSchema,
  newsListQuerySchema,
  createNewsBanner,
  listNewsBanners,
  listNewsBannersPage,
  listDeletedNewsBanners,
} from "@/lib/core/news";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;

  // Paged mode — Settings › News (2026-11-02): `limit` and `offset`, plus the
  // sort that has to run here for paging to mean anything. Without `limit`
  // this stays the full list it always was.
  if (params.has("limit")) {
    const parsed = newsListQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
    }
    return NextResponse.json(await listNewsBannersPage(parsed.data));
  }

  const deleted = params.get("deleted") === "true";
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
