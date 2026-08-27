import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { courtTypeInputSchema, createCourtType, listCourtTypes, listDeletedCourtTypes } from "@/lib/core/court-types";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const deleted = req.nextUrl.searchParams.get("deleted") === "true";
  const courtTypes = await (deleted ? listDeletedCourtTypes() : listCourtTypes());
  return NextResponse.json({ courtTypes });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = courtTypeInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const courtType = await createCourtType(parsed.data, BigInt(session.userId));
  return NextResponse.json({ courtType }, { status: 201 });
}
