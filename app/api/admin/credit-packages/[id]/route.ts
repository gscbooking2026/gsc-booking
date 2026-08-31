import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { creditPackageInputSchema, deleteCreditPackage, updateCreditPackage } from "@/lib/core/credit-packages";
import { parseIdParam } from "@/lib/params";

export async function PATCH(req: NextRequest, { params }: RouteContext<"/api/admin/credit-packages/[id]">) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = creditPackageInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const creditPackage = await updateCreditPackage(id, parsed.data, BigInt(session.userId));
  return NextResponse.json({ creditPackage });
}

export async function DELETE(_req: NextRequest, { params }: RouteContext<"/api/admin/credit-packages/[id]">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  await deleteCreditPackage(id);
  return NextResponse.json({ ok: true });
}
