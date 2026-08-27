import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { restoreCoupon } from "@/lib/core/coupons";
import { parseIdParam } from "@/lib/params";

export async function POST(_req: NextRequest, { params }: RouteContext<"/api/admin/coupons/[id]/restore">) {
  const { error } = await requireApiPermission("coupons.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const coupon = await restoreCoupon(id);
  return NextResponse.json({ coupon });
}
