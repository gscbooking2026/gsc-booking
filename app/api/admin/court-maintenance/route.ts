import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { createMaintenanceInputSchema, createMaintenanceWindow, listMaintenanceWindows } from "@/lib/core/court-maintenance";

export async function GET() {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const windows = await listMaintenanceWindows();
  return NextResponse.json({ windows });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = createMaintenanceInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const result = await createMaintenanceWindow(parsed.data, BigInt(session.userId));
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to create maintenance window." },
      { status: 400 },
    );
  }
}
