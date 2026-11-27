import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { restoreAnnouncement } from "@/lib/core/announcements";
import { parseIdParam } from "@/lib/params";

export async function POST(_req: NextRequest, { params }: RouteContext<"/api/admin/announcements/[id]/restore">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const announcement = await restoreAnnouncement(id);
  return NextResponse.json({ announcement });
}
