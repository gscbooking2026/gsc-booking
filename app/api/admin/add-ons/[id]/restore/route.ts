import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { restoreAddOn } from "@/lib/core/add-ons";
import { parseIdParam } from "@/lib/params";

export async function POST(_req: NextRequest, { params }: RouteContext<"/api/admin/add-ons/[id]/restore">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const addOn = await restoreAddOn(id);
  return NextResponse.json({ addOn });
}
