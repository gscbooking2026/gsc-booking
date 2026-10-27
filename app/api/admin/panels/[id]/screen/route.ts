import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { getPanelScreen, PanelError } from "@/lib/core/panels";
import { parseIdParam } from "@/lib/params";

/** Polled by /admin/panel/{id}/live. Same permission as the Live Courts board —
 *  it reads the same booking data, and staff watching a venue TV needn't be able
 *  to edit panels. */
export async function GET(req: NextRequest, { params }: RouteContext<"/api/admin/panels/[id]/screen">) {
  const { error } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const dateParam = req.nextUrl.searchParams.get("date") ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }

  try {
    const screen = await getPanelScreen(id, new Date(`${dateParam}T00:00:00.000Z`));
    return NextResponse.json(screen);
  } catch (e) {
    if (e instanceof PanelError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
