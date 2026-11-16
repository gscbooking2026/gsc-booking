import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  courtInputSchema,
  courtListQuerySchema,
  createCourt,
  listCourts,
  listCourtsPage,
  listDeletedCourts,
} from "@/lib/core/courts";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;

  // Paged mode — Settings › Courts (2026-11-02): `limit` and `offset`, plus the
  // search, chip and sort that have to run here for paging to mean anything.
  // Without `limit` this stays the full list the panel editor and walk-in
  // drawer ask for.
  if (params.has("limit")) {
    const parsed = courtListQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
    }
    return NextResponse.json(await listCourtsPage(parsed.data));
  }

  const deleted = params.get("deleted") === "true";
  const courts = await (deleted ? listDeletedCourts() : listCourts());
  return NextResponse.json({ courts });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = courtInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const court = await createCourt(parsed.data, BigInt(session.userId));
    return NextResponse.json({ court }, { status: 201 });
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      return NextResponse.json({ error: "A court with that code already exists." }, { status: 409 });
    }
    throw e;
  }
}

function isUniqueConstraintError(e: unknown) {
  return typeof e === "object" && e !== null && "code" in e && (e as { code?: string }).code === "P2002";
}
