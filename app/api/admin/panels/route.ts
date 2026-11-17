import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { createPanel, listPanels, PanelError, panelCreateSchema } from "@/lib/core/panels";

export async function GET() {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const panels = await listPanels();
  return NextResponse.json({ panels });
}

/** Creates a panel with no courts — they're added on the panel page. */
export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = panelCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const panel = await createPanel(parsed.data, BigInt(session.userId));
    return NextResponse.json({ panel }, { status: 201 });
  } catch (e) {
    if (e instanceof PanelError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
