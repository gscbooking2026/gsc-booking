import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { courtTypeInputSchema, deleteCourtType, updateCourtType } from "@/lib/core/court-types";
import { parseIdParam } from "@/lib/params";

export async function PATCH(req: NextRequest, { params }: RouteContext<"/api/admin/court-types/[id]">) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = courtTypeInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const courtType = await updateCourtType(id, parsed.data, BigInt(session.userId));
  return NextResponse.json({ courtType });
}

export async function DELETE(_req: NextRequest, { params }: RouteContext<"/api/admin/court-types/[id]">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  await deleteCourtType(id);
  return NextResponse.json({ ok: true });
}
