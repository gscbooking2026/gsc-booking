import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  creditAdjustmentTypeInputSchema,
  deleteCreditAdjustmentType,
  updateCreditAdjustmentType,
} from "@/lib/core/credit-adjustment-types";
import { parseIdParam } from "@/lib/params";

export async function PATCH(req: NextRequest, { params }: RouteContext<"/api/admin/credit-adjustment-types/[id]">) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = creditAdjustmentTypeInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const creditAdjustmentType = await updateCreditAdjustmentType(id, parsed.data, BigInt(session.userId));
  return NextResponse.json({ creditAdjustmentType });
}

export async function DELETE(_req: NextRequest, { params }: RouteContext<"/api/admin/credit-adjustment-types/[id]">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  await deleteCreditAdjustmentType(id);
  return NextResponse.json({ ok: true });
}
