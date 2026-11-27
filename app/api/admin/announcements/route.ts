import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  announcementInputSchema,
  announcementListQuerySchema,
  createAnnouncement,
  listAnnouncementsPage,
  listDeletedAnnouncements,
} from "@/lib/core/announcements";

/** Settings › Announcements: one page of the list (`limit`, `offset`, `sort`,
 *  `dir`), or the deleted ones with `?deleted=true`. */
export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;
  if (params.get("deleted") === "true") {
    return NextResponse.json({ announcements: await listDeletedAnnouncements() });
  }

  const parsed = announcementListQuerySchema.safeParse(Object.fromEntries(params));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
  }
  return NextResponse.json(await listAnnouncementsPage(parsed.data));
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = announcementInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const announcement = await createAnnouncement(parsed.data, BigInt(session.userId));
  return NextResponse.json({ announcement }, { status: 201 });
}
