import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  courtTypeInputSchema,
  courtTypeListQuerySchema,
  createCourtType,
  listCourtTypes,
  listCourtTypesPage,
  listDeletedCourtTypes,
} from "@/lib/core/court-types";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;

  // Paged mode — Settings › Court Types (2026-11-02): `limit` and `offset`,
  // plus the sort that has to run here for paging to mean anything. Without
  // `limit` this stays the full list the Courts picker asks for.
  if (params.has("limit")) {
    const parsed = courtTypeListQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
    }
    return NextResponse.json(await listCourtTypesPage(parsed.data));
  }

  const deleted = params.get("deleted") === "true";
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
