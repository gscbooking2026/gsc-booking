import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  sportInputSchema,
  sportListQuerySchema,
  createSport,
  listSports,
  listSportsPage,
  listDeletedSports,
} from "@/lib/core/sports";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;

  // Paged mode — Settings › Sports (2026-11-02): `limit` and `offset`, plus the
  // sort that has to run here for paging to mean anything. Without `limit` this
  // stays the full list the Courts and Trainers pickers ask for.
  if (params.has("limit")) {
    const parsed = sportListQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
    }
    return NextResponse.json(await listSportsPage(parsed.data));
  }

  const deleted = params.get("deleted") === "true";
  const sports = await (deleted ? listDeletedSports() : listSports());
  return NextResponse.json({ sports });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = sportInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const sport = await createSport(parsed.data, BigInt(session.userId));
    return NextResponse.json({ sport }, { status: 201 });
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      return NextResponse.json({ error: "A sport with that code already exists." }, { status: 409 });
    }
    throw e;
  }
}

function isUniqueConstraintError(e: unknown) {
  return typeof e === "object" && e !== null && "code" in e && (e as { code?: string }).code === "P2002";
}
