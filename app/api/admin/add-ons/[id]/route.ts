import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { addOnInputSchema, deleteAddOn, updateAddOn } from "@/lib/core/add-ons";
import { parseIdParam } from "@/lib/params";
import { removeImages } from "@/lib/core/image-storage";
import { ADD_ON_IMAGE_TARGET } from "@/lib/core/add-on-rules";

export async function PATCH(req: NextRequest, { params }: RouteContext<"/api/admin/add-ons/[id]">) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = addOnInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  // Saves first, then deletes the replaced/removed image file — so a failed
  // save never leaves the add-on pointing at a deleted file.
  const { addOn, stale } = await updateAddOn(id, parsed.data, BigInt(session.userId));
  if (stale) await removeImages(ADD_ON_IMAGE_TARGET.bucket, [stale]);
  return NextResponse.json({ addOn });
}

export async function DELETE(_req: NextRequest, { params }: RouteContext<"/api/admin/add-ons/[id]">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  await deleteAddOn(id);
  return NextResponse.json({ ok: true });
}
