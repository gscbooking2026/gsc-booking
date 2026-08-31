import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { bulkUpdateCourtTypeSlotsSchema, listCourtTypeSlots, updateCourtTypeSlots } from "@/lib/core/court-slots";
import { parseIdParam } from "@/lib/params";

export async function GET(_req: NextRequest, { params }: RouteContext<"/api/admin/court-types/[id]/slots">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id: courtTypeId, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const slots = await listCourtTypeSlots(courtTypeId);
  return NextResponse.json({ slots });
}

export async function PATCH(req: NextRequest, { params }: RouteContext<"/api/admin/court-types/[id]/slots">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id: courtTypeId, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = bulkUpdateCourtTypeSlotsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    await updateCourtTypeSlots(courtTypeId, parsed.data.slots);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to save slot times." },
      { status: 400 },
    );
  }

  const slots = await listCourtTypeSlots(courtTypeId);
  return NextResponse.json({ slots });
}
