import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { endMaintenanceWindow } from "@/lib/core/court-maintenance";
import { parseIdParam } from "@/lib/params";

export async function PATCH(_req: NextRequest, { params }: RouteContext<"/api/admin/court-maintenance/[id]">) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const window = await endMaintenanceWindow(id, BigInt(session.userId));
  return NextResponse.json({ window });
}
