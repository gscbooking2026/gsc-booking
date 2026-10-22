import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { gameInputSchema, deleteGame, updateGame } from "@/lib/core/games";
import { parseIdParam } from "@/lib/params";

export async function PATCH(req: NextRequest, { params }: RouteContext<"/api/admin/games/[id]">) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = gameInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const game = await updateGame(id, parsed.data, BigInt(session.userId));
    return NextResponse.json({ game });
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      return NextResponse.json({ error: "A game with that code already exists." }, { status: 409 });
    }
    throw e;
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteContext<"/api/admin/games/[id]">) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  await deleteGame(id);
  return NextResponse.json({ ok: true });
}

function isUniqueConstraintError(e: unknown) {
  return typeof e === "object" && e !== null && "code" in e && (e as { code?: string }).code === "P2002";
}
