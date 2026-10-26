import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { deletePanel, getPanel, PanelError, panelUpdateSchema, updatePanel } from "@/lib/core/panels";
import { parseIdParam } from "@/lib/params";

export async function GET(_req: NextRequest, { params }: RouteContext<"/api/admin/panels/[id]">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const panel = await getPanel(id);
  if (!panel) return NextResponse.json({ error: "Panel not found" }, { status: 404 });
  return NextResponse.json({ panel });
}

/** Partial save: name / columns / isActive, and `courtIds` as the full ordered
 *  court list (replaced in one transaction — a failure leaves the panel as it was). */
export async function PATCH(req: NextRequest, { params }: RouteContext<"/api/admin/panels/[id]">) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = panelUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const panel = await updatePanel(id, parsed.data, BigInt(session.userId));
    return NextResponse.json({ panel });
  } catch (e) {
    if (e instanceof PanelError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteContext<"/api/admin/panels/[id]">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  try {
    await deletePanel(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof PanelError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
