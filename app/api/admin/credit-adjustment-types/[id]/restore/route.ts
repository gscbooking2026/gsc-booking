import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { restoreCreditAdjustmentType } from "@/lib/core/credit-adjustment-types";
import { parseIdParam } from "@/lib/params";

export async function POST(
  _req: NextRequest,
  { params }: RouteContext<"/api/admin/credit-adjustment-types/[id]/restore">,
) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const creditAdjustmentType = await restoreCreditAdjustmentType(id);
  return NextResponse.json({ creditAdjustmentType });
}
