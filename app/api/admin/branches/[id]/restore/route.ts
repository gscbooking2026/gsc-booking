import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { restoreBranch } from "@/lib/core/branches";
import { parseIdParam } from "@/lib/params";

export async function POST(_req: NextRequest, { params }: RouteContext<"/api/admin/branches/[id]/restore">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const branch = await restoreBranch(id);
  return NextResponse.json({ branch });
}
